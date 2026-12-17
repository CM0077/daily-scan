"""Replay the unchanged screener using only completed candles at each signal time.

Use a fixed symbol list chosen before the tested session. This is not a historical NSE
membership reconstruction. Free Retired feed data is limited, may have gaps and is not a trade simulator.
"""
from __future__ import annotations

import argparse
import csv
import re
from datetime import date, datetime, time
from pathlib import Path

import pandas as pd

import nse_live_screener as scr
from performance import build_summary_pdf, summarise, write_json
from report import FINAL_CHECK, build_rows, quality_frame, session_index


def replay(data, symbols, day):
    seen = set()
    rows = []
    for now in pd.date_range(pd.Timestamp(datetime.combine(day, scr.FIRST_SIGNAL), tz=scr.IST),
                             pd.Timestamp(datetime.combine(day, scr.LAST_ENTRY), tz=scr.IST), freq=scr.CANDLE):
        # Explicitly withhold signal-time and later bars from the strategy code.
        at_signal = {symbol: scr.completed(frame, now) for symbol, frame in data.items()
                     if frame is not None and not frame.empty}
        expected = session_index(day, time(9, 15), now.time())
        if "NIFTY" not in at_signal or not expected.isin(at_signal["NIFTY"].index).all():
            continue
        eligible = [symbol for symbol in symbols if symbol in at_signal and
                    expected.isin(at_signal[symbol].index).all()]
        _, signals = scr.scan(at_signal, eligible, now, None, False, len(eligible))
        for s in signals:
            symbol = s["sym"]
            if symbol in seen or s["side"] != "BUY":
                continue
            seen.add(symbol)
            rows.append({"time": str(now), "time_ist": str(now), "symbol": symbol,
                         "entry": s["enter"], "stop": s["stop"],
                         "target1": s["t1"], "target2": s["t2"], "entry_setup":s.get("setup")})
    return rows


def run_session(data, symbols, day):
    required = [*symbols, "NIFTY"]
    missing_symbols = []
    warmup_symbols = []
    for symbol in required:
        frame = data.get(symbol)
        if frame is None or not session_index(day, time(9, 15), FINAL_CHECK).isin(frame.index).all():
            missing_symbols.append(symbol)
        if frame is None or not (frame.index.date < day).any():
            warmup_symbols.append(symbol)
    # Publishing a win rate for only the tickers that happen to load is selection bias.
    if missing_symbols or warmup_symbols:
        return [], {"complete": False, "missing_sessions": missing_symbols, "missing_warmup": warmup_symbols}
    rows = replay(data, symbols, day)
    outcomes = build_rows(pd.DataFrame(rows), data, day)
    return [{**r, "date": day.isoformat()} for r in outcomes], {
        "complete": True, "missing_sessions": [], "missing_warmup": []}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--date", required=True, type=date.fromisoformat)
    p.add_argument("--symbols", required=True, help="Comma-separated symbols chosen before the test")
    p.add_argument("--universe-as-of", type=date.fromisoformat, help="Date fixed list was actually chosen")
    p.add_argument("--out", type=Path, default=Path("reports"))
    p.add_argument("--csv", type=Path, default=Path("backtest_results.csv"), help="Legacy CSV output")
    a = p.parse_args()
    day = a.date
    now = pd.Timestamp.now(tz=scr.IST)
    if day > now.date() or (day == now.date() and now.time() < FINAL_CHECK):
        p.error("Choose a completed session")
    if a.universe_as_of is not None and a.universe_as_of >= day:
        p.error("Universe must have been fixed before the replay session")
    symbols = list(dict.fromkeys(s.strip().upper() for s in a.symbols.split(",") if s.strip()))
    if not symbols or any(not re.fullmatch(r"[A-Z0-9&-]{1,24}", s) or s == "NIFTY" for s in symbols):
        p.error("Supply valid NSE ticker symbols, excluding the Nifty market index")
    data, _ = scr.fetch_intraday_retired_feed(symbols)
    rows, quality = run_session({k: quality_frame(v, for_replay=True) for k, v in data.items()}, symbols, day)
    counts = {"start": day.isoformat(), "end": day.isoformat(), **summarise(rows, int(quality["complete"]))}
    warnings = [f"Universe: {len(symbols)} supplied symbols.",
                ("Universe selection date supplied by operator: " + a.universe_as_of.isoformat() if a.universe_as_of else
                 "Universe selection date unknown. Results may have hindsight or survivorship bias.")]
    if not quality["complete"]:
        warnings.append("No valid session replay: missing candles in " +
                        str(len(quality["missing_sessions"])) + " series; no preceding data in " +
                        str(len(quality["missing_warmup"])) + " series.")
    a.out.mkdir(parents=True, exist_ok=True)
    base = a.out / f"backtest_{day.isoformat()}"
    build_summary_pdf(base.with_suffix(".pdf"), "NSE historical replay", counts, rows, replay=True, warnings=warnings)
    write_json(base.with_suffix(".json"),
               {"hypothetical": True, "session": day.isoformat(), "universe": symbols,
                "universe_as_of": a.universe_as_of.isoformat() if a.universe_as_of else None,
                "data_quality": quality, "summary": counts, "signals": rows, "warnings": warnings})
    a.csv.parent.mkdir(parents=True, exist_ok=True)
    with a.csv.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["time", "symbol", "entry", "stop", "target1", "target2", "outcome"])
        for r in rows:
            writer.writerow([f'{r["date"]} {r["time"]}', r["sym"], r["entry"], r["stop"], r["t1"], r["t2"], r["result"]])
    print(f"Replay report saved: {base.with_suffix('.pdf')}; hypothetical, not realized returns.")
    if not quality["complete"]:
        print("Incomplete historical candles; no valid replay or target-hit rate was published.")


if __name__ == "__main__":
    main()
