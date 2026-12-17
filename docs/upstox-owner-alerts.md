# Owner-only Upstox notices (staging)

This module is not enabled in production. Never reuse the shared Retired feed alert secrets. Only enable a destination the owner expressly confirms is their own private inbox or individual Telegram bot DM. The notification contains a generic message and a sign-in-protected dashboard URL, not a stock name, quote, BUY/WAIT decision, report attachment, credentials or access token. Telegram checks the chosen chat is `private` before it will send.

## Enable after the owner confirms the channel and destination

- Telegram: an owner-controlled bot with a DM already started by the owner. Configure `UPSTOX_ALERT_TELEGRAM_BOT_TOKEN` and `UPSTOX_ALERT_TELEGRAM_CHAT_ID` as owner-only environment secrets. Enable via `UPSTOX_ALERT_TELEGRAM_ENABLED=true`; chat IDs must be positive, direct IDs, and confirmed private by Telegram.
- Email: an owner-controlled SMTP relay and a single approved private recipient. Configure `UPSTOX_ALERT_SMTP_HOST`, `UPSTOX_ALERT_SMTP_USERNAME`, `UPSTOX_ALERT_SMTP_PASSWORD`, `UPSTOX_ALERT_SMTP_FROM`, `UPSTOX_ALERT_SMTP_TO`, and optionally `UPSTOX_ALERT_SMTP_PORT` (TLS, default 465). Enable via `UPSTOX_ALERT_EMAIL_ENABLED=true`. Configure secrets directly in the private deployment settings, never in chat, logs, tracked files or environment dumps.
- Do not add either channel to shared Retired feed or research workflows. Keep out of any user-provided or PR-controlled checkouts. Use the reviewed Upstox pin and do not run a live test without the owner's approval.

## Integrate

Instantiate one `OwnerNotices` per owner production job. After the scanner successfully publishes a verified, non-replay result to its protected owner-only endpoint, call `notices.after_publish(result)`. Do not gate publication or scan success on notification delivery. For the Intraday loop, run notification I/O off the critical scan path (a serialized worker queue, with a bounded timeout, should be considered). Notify at most once per event class and strategy in a single job; the first fresh qualifying Intraday setup and the published Intraday and Delivery daily reports are supported. If notification deduplication across job restarts is required, keep only channel/session/event-class receipts in owner-only durable state (not public artifacts), and make check-and-set atomic before allowing automatic retries or overlapping jobs.

Tests: `python -m unittest discover -s tests -p 'test_upstox_owner_notices.py' -v`. Transports are mocked, not a live send.
