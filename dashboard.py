"""Local read-only dashboard. Run: python dashboard.py"""
import csv
import json
import re
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PAGE = (ROOT / "dashboard.html").read_text(encoding="utf-8")
IST = ZoneInfo("Asia/Kolkata")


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


def delivery_snapshot(reports):
    latest = read_json(ROOT / "delivery_snapshot.json", {})
    rows = signal_rows(ROOT / "delivery_signal_history.csv")
    session = latest.get("session")
    pdfs = sorted((p.name for p in reports.glob("delivery_*.pdf") if p.is_file()), reverse=True)
    replay_paths = sorted(reports.glob("delivery_backtest*.json"), reverse=True)
    events = read_json(ROOT / "delivery_events.json", [])
    if not events:
        events = read_json(ROOT / "delivery_events.json", {}).get("events", []) or latest.get("events", [])
    return {"snapshot": latest, "rows": [r for r in rows if session and (r.get("session") or r["time_ist"][:10]) == session],
            "history": rows[:1000], "history_total": len(rows), "events": events[-500:],
            "outcomes": read_json(ROOT / "delivery_outcomes.json", []),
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
    pdfs = sorted((p.name for p in reports.glob("*.pdf") if p.is_file() and not p.name.startswith("delivery_")), reverse=True)
    replay_paths = sorted(reports.glob("backtest_*.json"), reverse=True)
    replay = read_json(replay_paths[0], {}) if replay_paths else {}
    outcome_paths = sorted(reports.glob("outcomes_*.json"), reverse=True)
    outcome_date = outcome_paths[0].stem.removeprefix("outcomes_") if outcome_paths else None
    outcomes = read_json(outcome_paths[0], []) if outcome_paths else []
    events = read_json(ROOT / "events.json", [])
    if not events:
        events = read_json(ROOT / "events.json", {}).get("events", []) or latest.get("events", [])
    return {"performance": performance, "indices": indices, "history_counts": counts, "snapshot": latest,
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
        raise SystemExit(0)
    print("NSE PRO SCREENER: http://127.0.0.1:8765")
    ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
