"""Read-only Upstox V3 candle reader for isolated, owner-only research."""
from __future__ import annotations

from contextlib import nullcontext
from collections import defaultdict, deque
from datetime import date, datetime, timezone
import gzip
import json
import math
import re
from time import monotonic, sleep
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = "https://api.upstox.com/v3/historical-candle"
MASTER = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz"
KEY = re.compile(r"(?:NSE_EQ\|[A-Z0-9]{12}|NSE_INDEX\|[A-Za-z0-9 &.-]{1,60})\Z")


class FeedError(RuntimeError):
    def __init__(self, message="Feed unavailable", *, retry_after=None):
        super().__init__(message)
        self.retry_after = retry_after


def refusal_code(reason):
    """Categories shared by the local client, scan batches and audit records."""
    message = str(reason).lower()
    if 'rolling request budget' in message or 'local request budget' in message:
        return 'local_budget'
    if 'cooldown' in message:
        return 'cooldown'
    if ('rate limit' in message or 'too many requests' in message or
            re.search(r'(?<![0-9])429(?![0-9])', message)):
        return 'provider_limit'
    if (any(k in message for k in ('unauthorized', 'token', 'authorization', 'forbidden')) or
            re.search(r'(?<![0-9])40[13](?![0-9])', message)):
        return 'authorization'
    return None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def download(url, token=None):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        with build_opener(NoRedirect()).open(Request(url, headers=headers), timeout=15) as response:
            data = response.read(32 * 1024 * 1024 + 1)
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise FeedError("Upstox refused the market-data token.") from None
        if exc.code == 429:
            hint=(exc.headers or {}).get('Retry-After','')
            raise FeedError("Upstox rate limit reached; pause before retrying.",
                            retry_after=int(hint) if re.fullmatch(r'[0-9]{1,8}',hint) else None) from None
        raise FeedError(f"Upstox request failed (HTTP {exc.code}).") from None
    except (TimeoutError, URLError, OSError):
        raise FeedError("Could not reach Upstox.") from None
    if len(data) > 32 * 1024 * 1024:
        raise FeedError("Oversized Upstox response.")
    try:
        return json.loads(gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data)
    except (ValueError, OSError, EOFError):
        raise FeedError("Malformed Upstox response.") from None


class Instruments(dict):
    """EQ keys and current Upstox master tick increments in rupees."""


def equity_map(records):
    if not isinstance(records, list):
        raise FeedError("Invalid Upstox instrument master.")
    candidates = defaultdict(set)
    for row in records:
        if not isinstance(row, dict):
            continue
        key, symbol = row.get("instrument_key"), row.get("trading_symbol")
        if (row.get("segment") == "NSE_EQ" and row.get("instrument_type") == "EQ"
                and isinstance(key, str) and key.startswith("NSE_EQ|") and KEY.fullmatch(key)
                and isinstance(symbol, str) and symbol.strip()):
            candidates[symbol.strip().upper()].add(key)
    keys=Instruments({symbol: next(iter(v)) for symbol,v in candidates.items() if len(v)==1})
    keys.ticks={}
    for row in records:
        if not isinstance(row,dict):
            continue
        sym=str(row.get("trading_symbol","")).strip().upper()
        step=row.get("tick_size")
        if sym in keys and keys[sym]==row.get("instrument_key") and type(step) in (float,int) and step in (1,5,10,50,100,500):
            keys.ticks[sym]=step/100
    expiries=set()
    futures=set()
    for r in records:
        if not isinstance(r,dict) or r.get('segment')!='NSE_FO' or r.get('underlying_key')!='NSE_INDEX|Nifty 50':
            continue
        try:
            expiry=datetime.fromtimestamp(int(r['expiry'])/1000,timezone.utc).date().isoformat()
            if r.get('instrument_type') in ('CE','PE'):
                expiries.add(expiry)
            if r.get('instrument_type')=='FUT' and re.fullmatch(r'NSE_FO[|][0-9]{1,10}',str(r.get('instrument_key'))):
                futures.add((expiry,r['instrument_key']))
        except (TypeError,ValueError,KeyError,OverflowError,OSError):
            continue
    keys.expiries=sorted(expiries)
    keys.futures=sorted(futures)
    return keys


def parse(payload):
    if not isinstance(payload, dict) or payload.get("status") != "success":
        raise FeedError("Upstox did not return a successful candle response.")
    data = payload.get("data")
    rows = data.get("candles") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise FeedError("Upstox candle data is missing.")
    normalized = {}
    conflicts = set()
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) < 6:
            continue
        try:
            stamp = datetime.fromisoformat(row[0])
            if stamp.tzinfo is None:
                continue
            stamp = stamp.astimezone(timezone.utc)
            o, h, l, c, v = map(float, row[1:6])
        except (TypeError, ValueError, OverflowError):
            continue
        if not all(math.isfinite(x) for x in (o,h,l,c,v)) or not (0 < l <= min(o,c) <= max(o,c) <= h and v >= 0):
            continue
        values = o,h,l,c,v
        if stamp in normalized and values != normalized[stamp]:
            conflicts.add(stamp)
        normalized[stamp] = values
    return [(stamp, *normalized[stamp]) for stamp in sorted(normalized.keys() - conflicts)]


# Client budget only. No assumption about remaining shared quota.
# Six 270-equity scans plus ten indices consume 1,680 requests at steady state.
CANDLE_WINDOW_SECONDS = 1800
CANDLE_WINDOW_BUDGET = 1900
INTRADAY_SPACING = 0.32


def cooldown_seconds(attempt):
    return 240 * 2**(min(3, attempt) - 1)


class Client:
    def __init__(self, token, reader=download):
        if not token or not re.fullmatch(r"[A-Za-z0-9_.~+/-]{20,4096}={0,2}", token):
            raise FeedError("A valid read-only Upstox Analytics Token is required.")
        self._token, self._reader, self._last = token, reader, None
        self._recent = deque()
        self._quota_lock = Lock()
        self._spacing_lock = Lock()
        self._minute_lock = Lock()
        self._auth_blocked = False
        self._paused_until = 0.0
        self._limited_count = 0
        self._recovering = 0
        self._counts = defaultdict(int)

    def counts(self):
        """Monotonic per-process counters, independent of the rolling budget."""
        with self._quota_lock:
            return dict(self._counts)

    def _send(self, kind, *args):
        with self._quota_lock:
            self._counts[kind] += 1
        try:
            return self._reader(*args)
        except (FeedError, OSError, ValueError) as exc:
            status = getattr(exc,'code',None)
            code = refusal_code('HTTP '+str(status)) if status else refusal_code(exc)
            with self._quota_lock:
                self._counts['error_' + (code or 'transport')] += 1
                if type(status) is int and 400 <= status < 600:
                    self._counts['http_' + str(status)] += 1
            if isinstance(exc, FeedError):
                raise
            hint = (getattr(exc,'headers',None) or {}).get('Retry-After','')
            delay = int(hint) if str(hint).isdigit() and len(str(hint))<=8 else None
            message = 'HTTP '+str(status) if status in (429,401,403) else 'Read transport unavailable'
            raise FeedError(message, retry_after=delay) from None

    def check_token(self):
        """Use one market-data-only call; never import the owner's account."""
        return self.candles("NSE_INDEX|Nifty 50", "minutes", 5)

    def instruments(self):
        return equity_map(self._send('instrumentReads', MASTER))

    def candles(self, key, unit, interval, start=None, end=None, *, can_start=None):
        # Serialize minute requests through the response. A refusal must take
        # effect before another queued symbol can leave this client.
        with self._minute_lock if unit == "minutes" else nullcontext():
            return self._read_candles(key, unit, interval, start, end, can_start)

    def _read_candles(self, key, unit, interval, start, end, can_start):
        if not isinstance(key, str) or not KEY.fullmatch(key):
            raise ValueError("Invalid NSE instrument key.")
        if (unit, interval) not in (("minutes", 5), ("days", 1)):
            raise ValueError("Only 5-minute and daily candles are enabled.")
        intraday = start is None and end is None
        if not intraday:
            if type(start) is not date or type(end) is not date or start > end:
                raise ValueError("Invalid historical range.")
            if (end - start).days > (30 if unit == "minutes" else 750):
                raise ValueError("Historical range is too long for this adapter.")
        # Never hold the quota lock during spacing. An in-flight refusal must
        # be able to pause the next worker while that worker is still waiting.
        with self._spacing_lock:
            now = monotonic()
            with self._quota_lock:
                self._check_budget(now)
            if self._last is not None:
                spacing = INTRADAY_SPACING if unit == "minutes" else 0.16
                if self._recovering:
                    spacing = max(spacing, .40)
                sleep(max(0, spacing - (now - self._last)))
            if can_start is not None and not can_start():
                raise FeedError("Scan deadline reached before request.")
            with self._quota_lock:
                self._last = monotonic()
                self._check_budget(self._last)
                self._recent.append(self._last)
        path = ("/intraday" if intraday else "") + "/" + quote(key, safe="") + f"/{unit}/{interval}"
        if not intraday:
            path += f"/{end.isoformat()}/{start.isoformat()}"
        try:
            return parse(self._send('currentReads' if intraday else 'historyReads',ROOT + path, self._token))
        except FeedError as exc:
            code = refusal_code(exc)
            if code == 'authorization':
                with self._quota_lock:
                    self._auth_blocked = True
            elif code == 'provider_limit':
                # Share the pause across workers. Never retry an old candle.
                with self._quota_lock:
                    now = monotonic()
                    if now >= self._paused_until:
                        self._limited_count = min(3, self._limited_count + 1)
                        delay = cooldown_seconds(self._limited_count)
                        hint = getattr(exc, 'retry_after', None)
                        if type(hint) in (float, int) and math.isfinite(hint) and hint > 0:
                            delay = max(delay, hint)
                        self._paused_until = now + delay
                        self._recovering = 6
            raise

    def _check_budget(self, now):
        if self._auth_blocked:
            raise FeedError("Authorization refused for this client.")
        if now < self._paused_until:
            raise FeedError("Upstox rate limit cooldown. Waiting for a later scan.")
        while self._recent and now - self._recent[0] >= CANDLE_WINDOW_SECONDS:
            self._recent.popleft()
        if len(self._recent) >= CANDLE_WINDOW_BUDGET:
            raise FeedError("Owner-only rolling request budget reached.")

    def budget(self):
        """This client only. Never infer the remaining provider account allowance."""
        with self._quota_lock:
            now=monotonic()
            while self._recent and now-self._recent[0]>=CANDLE_WINDOW_SECONDS:
                self._recent.popleft()
            return dict(used=len(self._recent),recoveryScans=self._recovering,counts=dict(self._counts),authorizationBlocked=self._auth_blocked,remaining=CANDLE_WINDOW_BUDGET-len(self._recent),
                        cooldownSeconds=math.ceil(max(0,self._paused_until-now)))

    def completed_scan(self):
        with self._quota_lock:
            if monotonic() >= self._paused_until:
                self._limited_count = 0
                self._recovering = max(0, self._recovering - 1)
