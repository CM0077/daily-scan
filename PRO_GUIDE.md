# Reading NSE PRO Screener

- **BUY**: the unchanged strategy found a qualifying setup in available completed candles. It is not an execution instruction or a guaranteed win.
- **WATCH**: near the opening range; not a confirmed breakout.
- **DO NOT BUY**: none passed on a completed scan. **WAIT** instead means outside the entry window, data is insufficient, or a breakout candle is not complete.
- Scan counts use the eligible, observed shortlist before the top-10 cap. Missing stocks are shown separately, not counted as rejected. Breadth is for the observed shortlist, not the entire NSE.
- Historic performance uses logged BUY signals with verified post-entry data. Target-hit rate is the share of verified outcomes that reached Target 1 or 2. Missing/pending/unverified and resolved outcomes are disclosed separately. Prices and targets do not include execution costs, slippage, or fill assumptions.
- When the same 5-minute bar reaches a stop and a target, the report resolves it stop-first. A measured false breakout is a post-entry completed close at/below the signal-time opening-range high before the first target, where the observations permit that check.
- Use a declared, previously chosen universe for replay. Yahoo 5-minute history is limited; missing candles yield a coverage report, not an invented rate.

Example (supply your actual preselected universe and tested date):

```text
python backtest.py --date YYYY-MM-DD --symbols SYMBOL1,SYMBOL2 --universe-as-of YYYY-MM-DD
```

The replay looks only at completed bars available at each historical signal timestamp. No broker integration or risk-management module is installed.
