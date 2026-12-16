# Upstox owner research controls

Scope is NSE cash EQ shares in the private Upstox view. No orders. The existing Nifty LONG requirement stays in place for BUY. The 09:20 opening momentum check, 09:35 first confirmed breakout and 14:30 entry cutoff are strategy settings.

## Operational evidence

The first 60 names are used before 09:35 IST. The full shortlist is capped at 270. The owner client spaces five-minute candle requests by at least 0.32 seconds and caps candle requests at 1,900 per rolling 30 minutes. Provider throttling pauses minute requests for 4, 8 or 16 minutes. Scheduled checks resume with fresh bars after the pause. A complete benchmark and at least 60% usable stock data are required. WATCH is independent of Nifty direction from 09:30. Compare the stock and index percentage changes since their respective previous closes. Relative volume uses matching five-minute windows over up to 20 prior sessions, with at least 10 required.

Each automated run records an acknowledgement after a successful owner publication. A second write stores the receipt privately. A fresh bar, adequate coverage and acknowledgement within 180 seconds are required for a timely mark. Missing slots, WAIT and late results break the streak. The 20-session counter evaluates 63 boundaries per regular session. A manual one-shot scan cannot earn a receipt. A backup with opening_backup enabled runs the monitored loop. The first partial deployment day can be incomplete.

The owner tab flags an overdue scan and uses the existing optional browser notifications. Separate GitHub jobs check receipts at 09:24 and 14:38 IST. A failed check appears in Actions. Delivery of GitHub notifications depends on account settings. A delayed GitHub scheduler can delay both checks. Neither a countdown nor a green build certifies market-data quality.

## Research conventions

Active BUY outcomes and hypothetical candidates stay separate. All existing stock tests must pass. Neutral trials require at least 1 percentage point of relative strength and 2x relative volume. Bearish trials require 2 points, 2.5x volume and ADX of at least 25. These are experimental thresholds. Weekly trend and EMA 200 remain part of the independent Delivery strategy.

Assume one share, next complete bar open after receipt for Intraday or next regular session open for Delivery. Skip gaps through the entry bracket. Exit on the first stop or T1, otherwise at session end or the twentieth subsequent Delivery session. Gap stops use the open. Limit upside on target gaps to T1. Same-bar collisions with unknown order, missing bars and unverified liquidity are excluded from measured net results. Slippage is 5 basis points per side and estimated all-in fees are 10 basis points per side. This illustrative cost model cannot reproduce a broker contract note, exact taxes, fixed costs, partial fills or order-book liquidity.

The median-score experiment uses at least 20 training dates and 60 measured trades. It tests later entries after the training exits, then a second later paper block after validation exits. Each block requires 10 dates, 20 observations and 10 retained trades. Require positive average net returns above baseline twice before manual review. This retrospective calculation is recomputed on retained history. Preserve proposals separately for prospective evaluation. No automatic promotion. Read the experimental-trade aggregates separately. The +2% and +5% price excursions are distinct from net returns.

## Exchange references checked 16 December 2026

- [NSE regular sessions](https://www.nseindia.com/static/market-data/market-timings) and [2026 capital market calendar](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf). The closing bar is a continuous-session reference. Special sessions need separate validation. Unverified years remain disabled.
- [NSE tick sizes](https://nsearchives.nseindia.com/content/circulars/CMTR67133.pdf) and [Upstox instruments](https://upstox.com/developer/api-documentation/instruments/). Align research levels to recognized master increments when available. Unknown increments leave indicative values only.
- [Price bands and surveillance](https://www.nseindia.com/static/market-data/price-bands-surveillance-actions). OHLCV cannot verify current bands, suspensions, corporate actions or broker eligibility. Check current exchange notices separately.
- [Upstox API limits](https://upstox.com/developer/api-documentation/rate-limiting/). Keep one owner scanner active. A new cold run competes for quota with a running session.
