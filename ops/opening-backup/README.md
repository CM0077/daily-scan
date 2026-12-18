# Scheduled backup

The private Cron Worker checks for an active owner job before requesting a full Intraday session. After the close it requests date-specific checks for missing PDFs. Configure `SCAN_REPOSITORY`, `SCAN_REPOSITORY_ID` and the Worker secret `NSE_GITHUB_TOKEN`. Never put the token value in a repository.

Keep both weekday triggers from [the example configuration](wrangler.example.toml). Cloudflare uses UTC.

| Cron expression | Check in IST |
| --- | --- |
| `42 3 * * MON-FRI` | Opening at 09:12 |
| `12,48 10 * * MON-FRI` | Intraday PDF at 15:42 and Delivery at 16:18 |

The Worker targets `upstox-owner.yml` on `professional-upgrade`. Verify the workflow and run names against the active installation. A successful dispatch only confirms submission. Verify completion with the private scan receipts and dated report inventory.
