# Reading NSE PRO Screener

- **BUY**: the unchanged strategy found a qualifying setup in available completed candles. It is not an execution instruction or a guaranteed win.
- **WATCH**: near the opening range; not a confirmed breakout.
- **DO NOT BUY**: none passed on a completed scan. **WAIT** instead means outside the entry window, data is insufficient, or a breakout candle is not complete.
- Scan counts use the eligible, observed shortlist before the top-10 cap. Missing stocks are shown separately, not counted as rejected. Breadth is for the observed shortlist, not the entire NSE.
- Historic performance uses logged BUY signals with verified post-entry data. Target-hit rate is the share of verified outcomes that reached Target 1 or 2. Missing/pending/unverified and resolved outcomes are disclosed separately. Prices and targets do not include execution costs, slippage, or fill assumptions.
- When the same 5-minute bar reaches a stop and a target, the report resolves it stop-first. A measured false breakout is a post-entry completed close at/below the signal-time opening-range high before the first target, where the observations permit that check.
- Use a declared, previously chosen universe for replay. Retired feed 5-minute history is limited; missing candles yield a coverage report, not an invented rate.

Example (supply your actual preselected universe and tested date):

```text
python backtest.py --date YYYY-MM-DD --symbols SYMBOL1,SYMBOL2 --universe-as-of YYYY-MM-DD
```

The replay looks only at completed bars available at each historical signal timestamp. No broker integration or risk-management module is installed.

## Delivery mode

A separate end-of-day screen ranks qualifying long setups using completed daily and weekly candles. It checks multi-timeframe trend, the broad-market benchmark, liquidity, RSI, MACD, ADX, relative volume, prior breakout levels, and volatility. It uses its own research entries, stop and targets rather than the 5-minute intraday opening range. Targets and stops are scenarios, not instructions; a price can gap through a stop. Options, leverage, automatic orders and predictions of guaranteed profit are not included.

See the run's report and data coverage. Checkpoints and outcomes are measured for the chosen strategy and are not combined with intraday performance.

Delivery BUY uses a rising completed weekly EMA 20, a bullish Nifty 50 trend, price above an aligned daily EMA 20/50/200, RSI 52–72, ADX at least 20, positive and non-decreasing MACD histogram, at least 1.5× average daily volume, and a close above the preceding 20-session high without exceeding 1.5 ATR of extension. The liquidity shortlist uses at least ₹10 crore average preceding-session daily turnover; the strategy does not rank by the incomplete day's data. The stop is volatility-based and target references are 2R and 3R. WATCH is an earlier shortlist, not a BUY.

Delivery forward results start with the next trading session and track up to 20 sessions. Missing bars or a large price discontinuity are excluded from measured outcomes. If stop and target are both touched in one day, the result assumes stop first. A historical Delivery scan with `python delivery_screener.py --date YYYY-MM-DD` is isolated and does not count as a verified forward result. The reported target-hit rate is never a forecast.

## Delivery stock lookup

Open **Stock lookup** from the Delivery card on the overview. Search the NSE
ticker or company name. The lookup includes every stock in the published
Delivery universe, including stocks that did not qualify. Each measured score is
out of 100, represents the screener's rule alignment, and is not an estimate of
return or probability of profit. **WAIT** is shown for missing or stale data.
A previous score, when available, is marked historical; BUY levels are only
shown for a current verified BUY. Stocks outside the universe do not have a
Delivery score on this site.

## Technical validation

RSI, ATR, and ADX use Wilder smoothing with a reference-tested seed. A fully
rising RSI window can show 100; that still fails the BUY RSI band. Relative
volume compares matching intraday time windows and ignores incomplete historical
ones. At least ten complete prior windows are needed (up to twenty are averaged).
The stock and Nifty filters are evaluated through the same completed bar.

For new intraday records, outcomes start with the first full candle following
the recorded signal timestamp. Older logs without seconds keep their recorded
minute precision. Ambiguous stop/target touches still resolve stop-first.

Charts show completed closing prices, not live prices or OHLC candlesticks.
Delivery lookup provides up to 60 recent sessions where data is usable. Missing
observations are not joined by a line. The scoring rules and research-only
nature of all signals are unchanged.
