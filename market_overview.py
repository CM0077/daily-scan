"""Fetch completed Yahoo index candles; unavailable data is never fabricated."""
from concurrent.futures import ThreadPoolExecutor
from datetime import time
import math

import pandas as pd
import yfinance as yf
from screener_status import write_json

INDICES = {"nifty":"^NSEI","bank":"^NSEBANK","vix":"^INDIAVIX","it":"^CNXIT","auto":"^CNXAUTO","pharma":"^CNXPHARMA","fmcg":"^CNXFMCG","metal":"^CNXMETAL","realty":"^CNXREALTY","energy":"^CNXENERGY"}
IST = "Asia/Kolkata"


def quote(item, now):
    key, ticker = item
    try:
        frame = yf.Ticker(ticker).history(period="5d", interval="5m", timeout=12, auto_adjust=False)
        close = frame["Close"].dropna()
        close.index = close.index.tz_convert(IST)
        close = close[close.index + pd.Timedelta(minutes=5) <= now].between_time("09:15", "15:25")
        if close.empty:
            return key, None
        price = float(close.iloc[-1])
        last = close.index[-1] + pd.Timedelta(minutes=5)
        earlier = close[close.index.date < last.date()]
        previous = float(earlier.iloc[-1]) if not earlier.empty else None
        change = (price / previous - 1) * 100 if previous is not None and math.isfinite(previous) and previous > 0 else None
        delayed = now.time() <= time(15, 30) and (now-last).total_seconds() > 25*60
        return key, {"price":price, "time":str(last), "session_change":change,"delayed":delayed} if math.isfinite(price) else None
    except Exception as exc:
        print(f"{key}: unavailable: {type(exc).__name__}")
        return key, None


def main():
    now = pd.Timestamp.now(tz=IST)
    with ThreadPoolExecutor(max_workers=4) as executor:
        result = dict(executor.map(lambda item: quote(item, now), INDICES.items()))
    write_json("indices.json", {key: value for key, value in result.items() if value})


if __name__ == "__main__":
    main()
