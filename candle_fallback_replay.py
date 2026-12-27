"""Replay scanner inputs from authorized local files; never publish or place orders."""
import argparse
import csv
import json
import math
from collections import defaultdict
from datetime import datetime, time, timedelta, timezone
from threading import Lock
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
CANDLE = timedelta(minutes=5)
FIELDS = ("instrument_key", "timestamp", "open", "high", "low", "close", "volume")


def load_bars(path, cutoff, holidays):
    by_key, conflicts = defaultdict(dict), set()
    with open(path, encoding="utf-8-sig", newline="") as file:
        rows = csv.DictReader(file)
        headers = rows.fieldnames or []
        if len(headers) != len(FIELDS) or set(headers) != set(FIELDS):
            raise ValueError("Expected instrument_key,timestamp,open,high,low,close,volume")
        for row in rows:
            key = row["instrument_key"]
            if not key or key != key.strip() or None in row:
                continue
            try:
                stamp = datetime.fromisoformat(row["timestamp"])
                if stamp.tzinfo is None:
                    continue
                stamp = stamp.astimezone(IST)
                o, h, low, c, v = values = tuple(float(row[f]) for f in FIELDS[2:])
            except (ValueError, TypeError, OverflowError):
                continue
            if (stamp.weekday() >= 5 or stamp.date().isoformat() in holidays
                or stamp.minute % 5 or stamp.second or stamp.microsecond
                or not time(9, 15) <= stamp.time() <= time(15, 25)
                or stamp + CANDLE > cutoff or not all(map(math.isfinite, values))
                or not 0 < low <= min(o, c) <= max(o, c) <= h or v < 0):
                continue
            stamp = stamp.astimezone(timezone.utc)
            previous = by_key[key].get(stamp)
            if previous is not None and previous != values:
                conflicts.add((key, stamp))
            by_key[key][stamp] = values
    for key, stamp in conflicts:
        del by_key[key][stamp]
    return by_key, conflicts


class ReplayFeed:
    def __init__(self, primary, alternate, conflicts, session):
        self.primary, self.alternate = primary, alternate
        self.conflicts, self.session = conflicts, session
        self.used = set()
        self._lock = Lock()

    def candles(self, key, unit, interval, start=None, end=None):
        if (unit, interval) != ("minutes", 5):
            raise ValueError("Replay only supports completed five-minute bars")
        start, end = start or self.session, end or self.session
        current = self.primary.get(key, {})
        fallback = self.alternate.get(key, {})
        result = []
        for stamp in sorted(current.keys() | fallback.keys()):
            day = stamp.astimezone(IST).date()
            if not start <= day <= end or (key, stamp) in self.conflicts:
                continue
            if stamp in current:
                values = current[stamp]
            else:
                values = fallback[stamp]
                with self._lock:
                    self.used.add((key, stamp))
            result.append((stamp, *values))
        return result


def run_replay(primary_path, alternate_path, keys, universe, as_of, holidays):
    import pandas as pd
    from provider_owner_scan import intraday_pass

    if as_of.tzinfo is None:
        raise ValueError("--as-of must have an explicit UTC offset")
    now = as_of.astimezone(IST)
    cutoff = now.replace(minute=now.minute - now.minute % 5, second=0, microsecond=0)
    primary, conflicts = load_bars(primary_path, cutoff, holidays)
    alternate, _ = load_bars(alternate_path, cutoff, holidays)

    def run(secondary):
        feed = ReplayFeed(primary, secondary, conflicts, now.date())
        result = intraday_pass(feed, universe, keys, pd.Timestamp(now), holidays)
        metrics = result.get("metrics", {})
        return {
            "scanner_status": "WAIT" if result.get("status") == "WAIT" else "EVALUATED",
            "reason": metrics.get("reason") if result.get("status") == "WAIT" else None,
            "scanner_coverage": {k: metrics[k] for k in ("universe", "received", "missing") if k in metrics},
            "alternate_bars_read": len(feed.used),
            "alternate_symbols_read": len({key for key, _ in feed.used}),
        }

    return {
        "mode": "OFFLINE REPLAY — NO LIVE SIGNALS",
        "as_of_ist": now.isoformat(),
        "upstox_only": run({}),
        "upstox_plus_local_alternate": run(alternate),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstox", required=True, help="Local primary OHLCV CSV")
    parser.add_argument("--alternate", required=True, help="Authorized secondary OHLCV CSV in the same layout")
    parser.add_argument("--instruments", required=True, help="JSON object mapping scanner symbols to Upstox instrument keys, in roster order")
    parser.add_argument("--holidays", default="calendar_dates.json")
    parser.add_argument("--as-of", required=True, type=datetime.fromisoformat)
    args = parser.parse_args()
    with open(args.instruments, encoding="utf-8") as file:
        keys = json.load(file)
    if not isinstance(keys, dict) or not keys or not all(isinstance(k, str) and isinstance(v, str) and v for k,v in keys.items()):
        parser.error("--instruments must map symbols to nonempty instrument keys")
    if len(set(keys.values())) != len(keys):
        parser.error("--instruments must not map different symbols to the same key")
    with open(args.holidays, encoding="utf-8") as file:
        holidays = json.load(file)
    print(json.dumps(run_replay(args.upstox, args.alternate, keys, list(keys), args.as_of, holidays), indent=2))


if __name__ == "__main__":
    main()
