# Deployment

The implementation targets **professional-upgrade**. It does not merge or edit `main`.

1. In GitHub Actions, choose **NSE intraday screener → Run workflow → professional-upgrade** for a trial. Clear replay inputs to run the regular scanner.
2. The market run separates entry scanning from a second closing job, carrying over signals, alerts, and the shortlist. It keeps scanning and publishing during NSE regular hours. After close, download **dashboard-and-reports** from the run.
3. If GitHub Pages uses branch publishing, choose **professional-upgrade /docs**. The page fetches current snapshots separately, since commits made by the built-in Actions token do not themselves trigger branch-based Pages rebuilds. The dashboard/signal history is public on this public repository.
4. **Automatic scheduling:** GitHub's schedule trigger reads only the default branch. While the original `main` stays untouched and remains default, this upgraded workflow can be run manually on `professional-upgrade` but is not activated by cron there. To activate it later, review the upgrade and either approve a default-branch dispatcher or explicitly choose the upgraded branch as default. A delayed GitHub start or a delayed Yahoo candle can still push the 09:30 watchlist later. Do not treat an Actions success outside market hours as proof of an unattended session.

The regular-day filter uses the official **2026** NSE Capital Market circular [CMTR71775](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf). Special sessions are excluded. Update the calendar and verified-year list when the exchange publishes any amendments or the next year's equity schedule; the upgraded workflow will not scan an unverified year.

Browser alerts are opt-in, delivered while the dashboard is open and when the browser supports notifications. Telegram and email are off unless configured. For opt-in delivery, add the following repository **Actions secrets** using GitHub settings; never commit them:

- Telegram: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- Email (SMTP over TLS): `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, and `SMTP_TO`. Optionally set repository variable `SMTP_PORT` (default 465).
- Automated closing replay: optional repository variables `REPLAY_SYMBOLS` and `REPLAY_UNIVERSE_AS_OF`. The ticker list must have been selected and recorded independently of later performance, before the replay sessions. Use commas between NSE tickers. You can also run a separate historical replay manually with all three workflow inputs.

Do not store any user account or Groww credentials in this project. No alerts are sent to external destinations without the owner configuring them.
