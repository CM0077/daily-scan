"""Fetch completed Retired feed index candles; unavailable data is never fabricated."""
from concurrent.futures import ThreadPoolExecutor
from datetime import time
import math

import pandas as pd
from screener_status import write_json

INDICES = {"nifty":"^NSEI","bank":"^NSEBANK","vix":"^INDIAVIX","it":"^CNXIT","auto":"^CNXAUTO","pharma":"^CNXPHARMA","fmcg":"^CNXFMCG","metal":"^CNXMETAL","realty":"^CNXREALTY","energy":"^CNXENERGY"}
IST = "Asia/Kolkata"


def quote(item, now):
    raise RuntimeError('This market feed has been retired. Use the owner workspace.')


def main():
    now = pd.Timestamp.now(tz=IST)
    with ThreadPoolExecutor(max_workers=4) as executor:
        result = dict(executor.map(lambda item: quote(item, now), INDICES.items()))
    write_json("indices.json", {key: value for key, value in result.items() if value})


if __name__ == "__main__":
    main()
