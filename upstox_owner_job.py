"""Private job transport: the broker token never leaves Cloudflare."""
import base64
from collections import Counter
from threading import Lock
import hashlib
import hmac
import json
import os
import re
from urllib.parse import urlsplit
from pathlib import Path
import subprocess
from datetime import datetime
from time import monotonic, sleep
from tempfile import TemporaryDirectory
from upstox_data import refusal_code, FeedError, ROOT, MASTER, download

ORIGIN = "https://scan-k7m4q9.pages.dev"


def scan_summary(result):
    """A small, display-only record. Never reuse a scan as a new decision."""
    mode = result.get("mode")
    if (mode not in ("intraday", "delivery") or result.get("data_source") != "Upstox V3 OHLCV"
            or result.get("status") not in ("BUY", "WATCH", "DO NOT BUY") or result.get("replay")):
        return None
    metrics = result.get("metrics") or {}
    received, universe = metrics.get("received"), metrics.get("universe")
    if type(received) is not int or type(universe) is not int or not 0 < received <= universe:
        return None
    try:
        end = datetime.fromisoformat(result["candle_end"])
        stamp = datetime.fromisoformat(result["time_ist"])
        if not end.tzinfo or not stamp.tzinfo or end > stamp:
            return None
    except (KeyError, TypeError, ValueError):
        return None

    def symbols(key):
        values = (r.get("sym") or r.get("symbol") for r in result.get(key, []) if isinstance(r, dict))
        return [v for v in values if isinstance(v, str) and 0 < len(v) <= 40][:500]

    return dict(mode=mode, data_source=result["data_source"], status=result["status"],
                time_ist=result["time_ist"], candle_end=result["candle_end"],
                received=received, universe=universe, buys=symbols("signals"), watch=symbols("watches"))


class OwnerJob:
    def __init__(self):
        value = os.environ.get("DAILY_SCAN_PUBLISH_TOKEN","")
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}",value):
            raise FeedError("Owner scanner publishing is not configured.")
        signature = hmac.new(value.encode(),b"daily-scan:owner-upstox-job:v1",hashlib.sha256).digest()
        self._proof = base64.urlsafe_b64encode(signature).decode().rstrip("=")
        self._last_result = None
        self._saved = {}
        self._request_counts = Counter()
        self._count_lock = Lock()

    def _post(self, path, payload, expect):
        if path not in ("read","result","state"):
            raise ValueError("Unknown owner job route")
        data=json.dumps(payload,separators=(",",":"),allow_nan=False).encode()
        try:
            with TemporaryDirectory(prefix="daily-scan-owner-job-") as folder:
                cfg, out=Path(folder)/"auth",Path(folder)/"reply"
                cfg.write_text('header = "Authorization: Bearer '+self._proof+'"\n',encoding="ascii")
                header_path=Path(folder)/"headers"
                command=["curl","-q","-K",str(cfg),"--proto","=https","--silent","--max-time","30",
                    "--max-filesize","4000000","--output",str(out),"--write-out","%{http_code}",
                    "--dump-header",str(header_path),"--request","POST","--header","Content-Type: application/json",
                    "--data-binary","@-",ORIGIN+"/_publish/upstox/"+path]
                resource = payload.get("resource","candle") if path=="read" else path
                if resource not in ("candle","quotes","news","state","result","chain","expiries",
                                    "income-statement","balance-sheet","cash-flow","ratios","profile","ohlc"):
                    resource="other"
                with self._count_lock:
                    self._request_counts[resource]+=1
                response=subprocess.run(command,input=data,capture_output=True,check=False)
                with self._count_lock:
                    status_key=("http_"+response.stdout.decode("ascii") if not response.returncode
                                and re.fullmatch(rb"[0-9]{3}",response.stdout) else "transport_failure")
                    self._request_counts[status_key]+=1
                if response.returncode or not re.fullmatch(rb"\d{3}",response.stdout):
                    raise FeedError(f"Owner-only transport failure on {path} (curl {response.returncode}).")
                status=int(response.stdout)
                buf=out.read_bytes() if out.exists() else b""
                if status!=expect:
                    label="portal authorization" if buf==b"Forbidden." else "remote response"
                    if status==429:
                        headers=header_path.read_bytes() if header_path.exists() else b""
                        hints=re.findall(rb"(?im)^retry-after:[ \t]*([0-9]{1,8})[ \t]*\r?$",headers)
                        raise FeedError("Upstox rate limit reached; no Yahoo fallback.",
                                        retry_after=int(hints[-1]) if hints else None)
                    if status==401:
                        raise FeedError(f"Feed bridge or Upstox rejected the token on {path} (HTTP 401).")
                    if status==403:
                        raise FeedError(f"Owner-only bridge denied {path}: {label} (HTTP 403).")
                    raise FeedError(f"Owner-only bridge {path} returned HTTP {status}.")
                return None if expect==204 else json.loads(buf)
        except (TimeoutError,OSError,ValueError):
            raise FeedError(f"Owner-only feed bridge could not complete {path}.") from None

    def read(self,url,token=None):
        if url==MASTER:
            return download(MASTER)
        parts=urlsplit(url)
        if not url.startswith(ROOT+"/") or parts.query or parts.fragment:
            raise FeedError("Unexpected Upstox candle endpoint.")
        return self._post("read",{"path":parts.path},200)

    def news(self,keys):
        return self._post("read",{"resource":"news","keys":keys},200)

    def state(self,mode):
        state = self._post("state",{"mode":mode},200)
        for event in state.get("events", []):
            saved = event.get("saved_scan") if isinstance(event, dict) else None
            if isinstance(saved, dict) and saved.get("mode") == mode:
                self._saved.setdefault(mode, saved)
                break
        return state

    def publish(self,result):
        from upstox_insights import compact
        kept=dict(result)
        if result.get("mode") in ("delivery","intraday"):
            compact(kept)
        # The portal retains events across WAITs. Attach history to an existing
        # event so there is no new alert, trade, or additional network request.
        mode = kept.get("mode")
        summary = scan_summary(kept)
        saved = summary or getattr(self, "_saved", {}).get(mode)
        events = kept.get("events")
        if saved and events:
            rows = [dict(row) for row in events]
            for row in rows:
                row.pop("saved_scan", None)
            rows[-1]["saved_scan"] = saved
            candidate = dict(kept, events=rows)
            if len(json.dumps(candidate, separators=(",", ":")).encode()) <= 1450000:
                kept = candidate
        # The receipt updates the same private key as the primary snapshot.
        # Keep successive writes apart and retry only transient publication failures.
        for attempt in range(2):
            if self._last_result is not None:
                remaining=(2.0 if attempt else 1.1)-(monotonic()-self._last_result)
                if remaining>0:
                    sleep(remaining)
            if attempt and hasattr(self,"_request_counts"):
                self._request_counts["publish_retries"]+=1
            if attempt and kept.get("mode")=="intraday" and kept.get("candle_end"):
                candle=datetime.fromisoformat(kept["candle_end"])
                if (datetime.now(candle.tzinfo)-candle).total_seconds()>=180:
                    raise FeedError("Publication retry too close to the next candle.")
            try:
                receipt = self._post("result",kept,204)
                if summary:
                    self._saved[mode] = summary
                return receipt
            except FeedError as exc:
                transient=("transport failure","HTTP 500","HTTP 502","HTTP 503","HTTP 504","rate limit")
                if getattr(exc,"retry_after",None) and exc.retry_after>2:
                    raise
                if attempt or refusal_code(exc) or not any(message in str(exc) for message in transient):
                    raise
            finally:
                self._last_result=monotonic()
