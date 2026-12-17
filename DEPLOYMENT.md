# Deployment

The implementation targets **professional-upgrade**. It does not merge or edit `main`.

1. In GitHub Actions, choose **NSE intraday screener → Run workflow → professional-upgrade** for a trial. Clear replay inputs to run the regular scanner.
2. The market run separates entry scanning from a second closing job, carrying over signals, alerts, and the shortlist. It keeps scanning and publishing during NSE regular hours. After close, download **dashboard-and-reports** from the run.
3. If GitHub Pages uses branch publishing, choose **professional-upgrade /docs**. The page fetches current snapshots separately, since commits made by the built-in Actions token do not themselves trigger branch-based Pages rebuilds. The dashboard/signal history is public on this public repository.
4. **Automatic scheduling:** GitHub's schedule trigger reads only the default branch. While the original `main` stays untouched and remains default, this upgraded workflow can be run manually on `professional-upgrade` but is not activated by cron there. To activate it later, review the upgrade and either approve a default-branch dispatcher or explicitly choose the upgraded branch as default. A delayed GitHub start or a delayed Retired feed candle can delay or suppress the 09:20 early results. Do not treat an Actions success outside market hours as proof of an unattended session.

The regular-day filter uses the official **2026** NSE Capital Market circular [CMTR71775](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf). Special sessions are excluded. Update the calendar and verified-year list when the exchange publishes any amendments or the next year's equity schedule; the upgraded workflow will not scan an unverified year.

Browser alerts are opt-in, delivered while the dashboard is open and when the browser supports notifications. Telegram and email are off unless configured. For opt-in delivery, add the following repository **Actions secrets** using GitHub settings; never commit them:

- Telegram: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- Email (SMTP over TLS): `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, and `SMTP_TO`. Optionally set repository variable `SMTP_PORT` (default 465).
- Automated closing replay: optional repository variables `REPLAY_SYMBOLS` and `REPLAY_UNIVERSE_AS_OF`. The ticker list must have been selected and recorded independently of later performance, before the replay sessions. Use commas between NSE tickers. You can also run a separate historical replay manually with all three workflow inputs.

Do not store any user account or Groww credentials in this project. No alerts are sent to external destinations without the owner configuring them.

## Intraday and Delivery

Both views use the same Pages deployment. The Intraday scanner and Delivery daily scanner keep separate event, signal, performance, and report files. A combined run publishes the intraday close report first; Delivery is evaluated after approximately **15:58 IST**, allowing the regular session and closing auction time to finish and time for Retired feed delivery. The feed can arrive later. An incomplete Delivery snapshot displays **WAIT**, not zero qualified BUY setups.

For an after-hours Delivery-only refresh, choose **NSE intraday screener → Run workflow → professional-upgrade**, turn on **Run Delivery only**, and leave replay inputs blank. This does not run intraday or change `main`. When the automatic schedule is separately activated, a combined trading-day run handles both modes. After the workflow finishes you can also download its Delivery PDF from **Artifacts**.

To inspect a past Delivery setup independently, fill **Delivery point-in-time research date**, leave **historical replay date** blank, and optionally supply a fixed ticker list in the replay symbols field. GitHub uploads the historical research PDF and snapshot as a separate artifact. It does not update the live website or create a verified forward outcome.

Delivery defaults to the [official Nifty 100 constituents](https://www.niftyindices.com/indices/equity/broad-based-indices/nifty-100), with a bundled NSE snapshot as fallback. Its BUY list contains every qualifier within that coverage. The separate Intraday universe is unchanged. For slower broader local research, run `python delivery_screener.py --all-eq --out delivery_broad_research`. Do not use that separate output as the default dashboard snapshot.

Updates to the Delivery engine or the constituent fallback on `professional-upgrade` also trigger a one-time Delivery refresh. This refresh does not change the default branch or turn on the daily schedule.

Publishing exports to a temporary directory so the tracked local demo files do not block a clean update. Git pushes are fast-forward only; if an external edit moves the branch during a run, start a new run on the updated branch rather than forcing a push.
