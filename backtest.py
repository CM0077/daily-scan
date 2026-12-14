"""Replay a fixed user-selected universe on historical 5-minute candles.
Not a point-in-time NSE universe reconstruction; no execution or fee simulation.
"""
import argparse
from datetime import datetime, time
import pandas as pd
import nse_live_screener as scr

def replay(data, symbols, day):
    seen = set()
    rows = []
    for now in pd.date_range(pd.Timestamp(datetime.combine(day,time(9,35)),tz=scr.IST),
                             pd.Timestamp(datetime.combine(day,time(14,30)),tz=scr.IST),freq="5min"):
        bias, signals = scr.scan(data,symbols,now,None,False,10)
        for s in signals:
            key = (s["sym"],s["side"])
            if key in seen or s["side"] != "BUY":
                continue
            seen.add(key)
            rows.append({"time":str(now),"symbol":s["sym"],"entry":s["enter"],"stop":s["stop"],"target1":s["t1"],"target2":s["t2"],
                         "outcome":scr.signal_outcome(data[s["sym"]],day,now.strftime("%H:%M"),s["stop"],s["t1"],s["t2"],time(15,30))})
    return rows

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--date",required=True)
    p.add_argument("--symbols",required=True,help="Comma-separated fixed historical universe")
    a=p.parse_args()
    day=datetime.strptime(a.date,"%Y-%m-%d").date()
    if day>=pd.Timestamp.now(tz=scr.IST).date():
        p.error("Choose a completed historical day")
    symbols=list(dict.fromkeys(s.strip().upper() for s in a.symbols.split(",") if s.strip()))
    data, count=scr.fetch_intraday_yahoo(symbols)
    if count<len(symbols) or "NIFTY" not in data or any(not (data[s].index.date==day).any() for s in symbols+["NIFTY"]):
        raise SystemExit("Incomplete historical data; no valid replay")
    rows=replay(data,symbols,day)
    pd.DataFrame(rows,columns=["time","symbol","entry","stop","target1","target2","outcome"]).to_csv("backtest_results.csv",index=False)
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table
    from reportlab.lib.styles import getSampleStyleSheet
    from collections import Counter
    from pathlib import Path
    root = Path("reports"); root.mkdir(exist_ok=True)
    styles = getSampleStyleSheet()
    counts = Counter(x["outcome"] for x in rows)
    story = [Paragraph("Historical NSE replay", styles["Title"]), Paragraph(f"{day}: fixed selected universe; hypothetical outcomes, no fees or execution simulation.", styles["Normal"]), Spacer(1,12), Table([["Outcome","Count"]]+list(counts.items()))]
    SimpleDocTemplate(str(root / f"backtest_{day}.pdf")).build(story)
    print(f"{len(rows)} historical BUY setups; outcomes are hypothetical, not realized returns.")
