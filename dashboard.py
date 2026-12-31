"""Local read-only dashboard. Run: python dashboard.py"""
import csv
import json
import math
import re
from datetime import date, datetime, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PAGE = (ROOT / "dashboard.html").read_text(encoding="utf-8")
IST = ZoneInfo("Asia/Kolkata")
INTRADAY_HIT_THRESHOLD_PCT = 2


def read_json(path, default):
    try:
        result = json.loads(path.read_text(encoding="utf-8"), parse_constant=lambda _: None)
        return result if isinstance(result, type(default)) else default
    except (OSError, ValueError):
        return default


def signal_rows(path):
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r.get("time_ist") and r.get("symbol") and r.get("side")]
    return sorted(rows, key=lambda r: r["time_ist"], reverse=True)


def intraday_entry_hit_rate(reports, buys, now):
    """Count BUY signals that rose strictly more than 2% after entry."""
    from success_boxes import counts, historical_result
    baseline = read_json(reports / "entry_hit_baseline.json", {})
    seed = baseline.get("sessions", {})
    # Retain closed dates even after the underlying raw reports are archived.
    today = now.date().isoformat()
    box_days = {day: group for day, group in baseline.get("box_days", {}).items()
                if day < today or (day == today and now.time() >= time(15, 30))}
    sessions = {day: rows for day, rows in seed.items() if isinstance(rows, list)} if isinstance(seed, dict) else {}
    for path in reports.glob("outcomes_*.json"):
        session = path.stem.removeprefix("outcomes_")
        sessions[session] = read_json(path, [])
    logged = {}
    for row in sorted(buys, key=lambda item: item["time_ist"]):
        if row["side"] != "BUY":
            continue
        stamp = row["time_ist"]
        logged.setdefault(stamp[:10], {}).setdefault(row["symbol"].strip().upper(), row)

    def paise_price(value):
        try:
            x = float(value)
        except (ValueError, TypeError, OverflowError):
            return None
        paise = x * 100
        return round(paise) if math.isfinite(paise) and paise >= 1 else None

    def signal_time(value):
        try:
            return time.fromisoformat(str(value)[:8])
        except ValueError:
            return None

    def rate(hits, measured):
        return 100 * hits / measured if measured else None

    hits = measured = unmeasured = session_count = 0
    latest = None
    for day, outcomes in sorted(sessions.items()):
        try:
            session = date.fromisoformat(day)
        except ValueError:
            continue
        if session > now.date() or (session == now.date() and now.hour * 60 + now.minute < 930):
            continue
        lookup = {}
        for row in outcomes:
            if isinstance(row, dict):
                sym = str(row.get("sym", "")).strip().upper()
                key = (sym, signal_time(row.get("time")))
                lookup.setdefault(key, row)
        day_hits = day_measured = 0
        box_results = []
        for symbol, signal in logged.get(day, {}).items():
            when = signal_time(signal["time_ist"][11:19])
            row = lookup.get((symbol, when), {})
            peak, entry = paise_price(row.get("peak")), paise_price(signal.get("entry"))
            if when is None or peak is None or entry is None or paise_price(row.get("entry")) != entry:
                box_results.append("unmeasured")
                continue
            box_results.append(historical_result({**signal, **row}))
            day_measured += 1
            # Integer paise avoids floating-point noise at the exact 2% boundary.
            day_hits += peak * 100 > entry * (100 + INTRADAY_HIT_THRESHOLD_PCT)
        if day not in box_days:
            box_days[day] = counts(box_results)
        day_unknown = len(logged.get(day, {})) - day_measured
        before = rate(hits, measured)
        hits += day_hits
        measured += day_measured
        unmeasured += day_unknown
        session_count += bool(day_measured)
        after = rate(hits, measured)
        latest = {"session": day, "hits": day_hits, "measured": day_measured, "unmeasured": day_unknown,
                  "rate": rate(day_hits, day_measured),
                  "change_pp": round(after - before, 6) if after is not None and before is not None else None}
    return {"box_days": box_days, "threshold_pct": INTRADAY_HIT_THRESHOLD_PCT, "hits": hits, "measured": measured, "unmeasured": unmeasured,
            "sessions": session_count, "rate": rate(hits, measured), "latest": latest}


def delivery_entry_hit_rate(buys, outcomes, asof):
    """Use complete 20-session windows for the rate; show early hits separately."""
    def key(row):
        return (str(row.get("session") or row.get("time_ist", "")[:10]),
                str(row.get("symbol") or row.get("sym", "")).strip().upper())

    records = {key(row) for row in buys if row.get("side") == "BUY" and key(row)[0] <= asof}
    metrics = {key(row): row.get("price_hit") for row in outcomes if isinstance(row, dict)}
    batches = {}
    pending = early_hits = unmeasured = 0
    for item in records:
        trace = metrics.get(item) or {}
        if trace.get("threshold_pct") != 5 or trace.get("horizon") != 20:
            pending += 1
            continue
        status, end = trace.get("status"), trace.get("maturity_session")
        if not end or end > asof:
            pending += 1
            early_hits += status == "hit"
        elif status in ("hit", "miss"):
            group = batches.setdefault(end, [0, 0])
            group[0] += status == "hit"
            group[1] += 1
        else:
            unmeasured += 1
    latest = None
    hits = measured = 0
    for day, (daily_hits, daily_measured) in sorted(batches.items()):
        before = 100 * hits / measured if measured else None
        hits += daily_hits
        measured += daily_measured
        after = 100 * hits / measured
        latest = {"session": day, "hits": daily_hits, "measured": daily_measured,
                  "change_pp": round(after - before, 6) if before is not None else None}
    return {"threshold_pct": 5, "horizon": 20, "hits": hits, "measured": measured,
            "pending": pending, "early_hits": early_hits, "unmeasured": unmeasured,
            "rate": 100 * hits / measured if measured else None, "latest": latest}


def private_pdf_inventory():
    # The protected publisher keeps PDF bodies outside GitHub.
    inventory = read_json(ROOT / "private_report_inventory.json", [])
    if not isinstance(inventory, list):
        return set()
    return {x for x in inventory if isinstance(x, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf", x)}


def event_list(name, fallback):
    data = read_json(ROOT / name, [])
    if not data:
        data = read_json(ROOT / name, {}).get("events")
    if not isinstance(data, list) or not data:
        data = fallback.get("events")
    return data if isinstance(data, list) else []


def delivery_snapshot(reports):
    latest = read_json(ROOT / "delivery_snapshot.json", {})
    rows = signal_rows(ROOT / "delivery_signal_history.csv")
    session = latest.get("session")
    pdfs = sorted({p.name for p in reports.glob("delivery_*.pdf") if p.is_file()} | {p for p in private_pdf_inventory() if p.startswith("delivery_")}, reverse=True)
    replay_paths = sorted(reports.glob("delivery_backtest*.json"), reverse=True)
    events = event_list("delivery_events.json", latest)
    outcomes = read_json(ROOT / "delivery_outcomes.json", [])
    hits = delivery_entry_hit_rate(rows, outcomes, datetime.now(IST).date().isoformat())
    hits["box_days"] = latest.get("box_days", {})
    return {"snapshot": latest, "entry_hit_rate": hits, "rows": [r for r in rows if session and (r.get("session") or r["time_ist"][:10]) == session],
            "history": rows[:1000], "history_total": len(rows), "events": events[-500:],
            "outcomes": outcomes,
            "system": read_json(ROOT / "delivery_status.json", {}),
            "report_files": pdfs, "performance": read_json(ROOT / "delivery_performance.json", {})
            or read_json(reports / "delivery_performance.json", {}),
            "backtest": read_json(replay_paths[0], {}) if replay_paths else {}}


def snapshot():
    now = datetime.now(IST)
    day = now.date().isoformat()
    minute = now.hour * 60 + now.minute
    holidays = read_json(ROOT / "exchange_holidays.json", {})
    market = "CLOSED"
    if now.weekday() < 5 and day not in holidays:
        if 540 <= minute < 555:
            market = "PRE-OPEN"
        elif 555 <= minute < 930:
            market = "OPEN"
    all_rows = signal_rows(ROOT / "signals_log.csv")
    rows = [r for r in all_rows if r["time_ist"].startswith(day)]
    counts = {}
    for r in all_rows:
        if r["side"] == "BUY":
            date = r["time_ist"][:10]
            counts[date] = counts.get(date, 0) + 1
    latest = read_json(ROOT / "market_snapshot.json", {})
    indices = read_json(ROOT / "indices.json", {})
    reports = ROOT / "reports"
    performance = read_json(reports / "performance.json", {})
    pdfs = sorted({p.name for p in reports.glob("*.pdf") if p.is_file() and not p.name.startswith("delivery_")} | {p for p in private_pdf_inventory() if not p.startswith("delivery_")}, reverse=True)
    replay_paths = sorted(reports.glob("backtest_*.json"), reverse=True)
    replay = read_json(replay_paths[0], {}) if replay_paths else {}
    outcome_paths = sorted(reports.glob("outcomes_*.json"), reverse=True)
    outcome_date = outcome_paths[0].stem.removeprefix("outcomes_") if outcome_paths else None
    outcomes = read_json(outcome_paths[0], []) if outcome_paths else []
    events = event_list("events.json", latest)
    return {"performance": performance, "entry_hit_rate": intraday_entry_hit_rate(reports, all_rows, now), "indices": indices, "history_counts": counts, "snapshot": latest,
            "day": day, "now": now.isoformat(timespec="seconds"), "market": market, "rows": rows,
            "history": all_rows[:1000], "history_total": len(all_rows), "holidays": holidays,
            "calendar_years": sorted({d[:4] for d in holidays}),
            "report_files": pdfs, "backtest": replay, "outcome_date": outcome_date, "outcomes": outcomes[:200],
            "events": events[-500:], "system": read_json(ROOT / "system_status.json", {}),
            "delivery": delivery_snapshot(reports)}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/":
            data, kind = PAGE.encode("utf-8"), "text/html; charset=utf-8"
        elif path == "/market-impact.json":
            data = json.dumps(read_json(ROOT / "docs" / "market-impact.json", {})).encode("utf-8")
            kind = "application/json"
        elif path == "/api/signals":
            try:
                data, kind = json.dumps(snapshot(), allow_nan=False).encode("utf-8"), "application/json"
            except (OSError, csv.Error, ValueError):
                self.send_error(503, "Signal log unavailable")
                return
        elif re.fullmatch(r"/reports/[-A-Za-z0-9_.]+\.pdf", path):
            report = ROOT / "reports" / path.rpartition("/")[2]
            try:
                if not report.is_file() or report.is_symlink():
                    raise FileNotFoundError(report)
                data, kind = report.read_bytes(), "application/pdf"
            except OSError:
                self.send_error(404, "Report not found")
                return
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", action="store_true")
    parser.add_argument("--output", type=Path, default=ROOT / "site")
    args = parser.parse_args()
    if args.export:
        out = args.output
        out.mkdir(exist_ok=True)
        (out / "index.html").write_text(PAGE, encoding="utf-8")
        (out / "snapshot.json").write_text(json.dumps(snapshot(), allow_nan=False), encoding="utf-8")
        impact = read_json(ROOT / "docs" / "market-impact.json", {})
        if impact:
            (out / "market-impact.json").write_text(json.dumps(impact), encoding="utf-8")
        raise SystemExit(0)
    print("NSE PRO SCREENER: http://127.0.0.1:8765")
    ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
