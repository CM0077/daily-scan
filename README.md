# NSE PRO Screener

An NSE equity research dashboard with opening-range stock setups, a market overview, signal history, notifications, and PDF reports. It uses free, unofficial retired data feed data; it does not place orders. Use Groww manually.

## Run locally

Open a terminal in this folder and run:

```text
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
python nse_live_screener.py --source demo
python dashboard.py
```

The dashboard opens at <http://127.0.0.1:8765>. During the regular trading session, run `python nse_live_screener.py --cloud` in a second terminal to update it. On Windows you can use `RUN_NSE_PRO.bat`. Run `python report.py` and `python performance.py` after the session for PDFs and measured performance.

## What the times mean (IST)

- **09:05**: Cloud preparation when the schedule is activated. A next-session liquidity shortlist is warmed after the prior session where available.
- **09:20–09:34**: Early BUY checks on up to 60 liquid stocks; a Nifty 100 liquidity shortlist is used temporarily if the full cache is unavailable. Uses the completed opening candle, Nifty trend, relative volume and the existing momentum/risk filters. It is not a 15-minute opening-range breakout. Missing or delayed bars show WAIT.
- **09:30**: WATCH candidates can appear after the opening range is complete and Retired feed has supplied the data. A WATCH is not a BUY.
- **09:35 or later**: First possible confirmed BUY with a completed 5-minute breakout candle. The existing strategy and its signal thresholds are unchanged.
- **14:30**: Existing new-entry cutoff; the second job keeps tracking prior signals.
- **15:30**: End-of-continuous-session reference from the 5-minute Retired feed candle, **not** the official NSE closing-auction price. The PDF is generated after close to allow for data delivery.
- If coverage is inadequate, candles have gaps, or the feed is stale, the dashboard displays **WAIT** and reports missing checkpoints instead of filling in prices.

## GitHub and alerts

See [DEPLOYMENT.md](DEPLOYMENT.md) for the branch, Actions, Pages, calendar, and optional alerts. See [PRO_GUIDE.md](PRO_GUIDE.md) for how to read outcomes and replay results.

## One website, two modes

- **Intraday:** early 5-minute momentum from 09:20, followed by the unchanged opening-range breakout rules from 09:35. The dashboard ranks all reported BUY setups, shows the strongest first and keeps the other tools in **More**. Opening-range WATCH starts at 09:30; the first confirmed opening-range breakout can occur at 09:35. The setup is not a same-day execution instruction.
- **Delivery:** independent daily/weekly strategy for multi-session research. It evaluates the liquid Nifty 100 universe by default using completed daily and weekly data, market direction, trend, momentum, relative volume, breakout levels and volatility. It produces a separate BUY/WATCH list, history, outcomes, and closing PDF. Signals in this mode are not intraday signals and may evolve over subsequent sessions.

Run the Delivery scanner after the daily bars have settled:

```text
python delivery_screener.py
```

Open the same dashboard and tap **Delivery** at the top. Switch back to **Intraday** without reloading a different website. All setups are rule-based research from an unofficial feed; neither mode connects to or submits orders in Groww.
