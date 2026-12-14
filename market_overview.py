"""Fetch timestamped indicative index quotes; missing data stays unavailable."""
import json
from pathlib import Path
import math
import yfinance as yf

def main():
    result = {}
    for key, ticker in {"nifty":"^NSEI","bank":"^NSEBANK","vix":"^INDIAVIX","it":"^CNXIT","auto":"^CNXAUTO","pharma":"^CNXPHARMA","fmcg":"^CNXFMCG","metal":"^CNXMETAL","realty":"^CNXREALTY","energy":"^CNXENERGY"}.items():
        try:
            frame = yf.Ticker(ticker).history(period="1d", interval="5m", timeout=15)
            close = frame["Close"].dropna()
            if not close.empty and math.isfinite(float(close.iloc[-1])):
                result[key] = {"price":float(close.iloc[-1]), "time":str(close.index[-1]), "session_change":float((close.iloc[-1]/close.iloc[0]-1)*100) if close.iloc[0] else None}
        except Exception as exc:
            print(f"{key}: unavailable: {exc}")
    path = Path(__file__).resolve().parent / "indices.json"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(result), encoding="utf-8")
    tmp.replace(path)

if __name__ == "__main__":
    main()
