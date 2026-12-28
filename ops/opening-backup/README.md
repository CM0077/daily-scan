# Daily Scan opening and report backups

The Worker runs on weekdays in India Standard Time. It has no public HTTP handler. The Upstox owner scanner and the shared workflow have separate data and separate dispatch decisions.

| IST | Scheduled action |
| --- | --- |
| 08:49 | GitHub schedules the Upstox owner session. |
| 09:02 | Cloudflare checks the owner run and starts a backup if needed. |
| 09:05 | GitHub schedules the shared workflow. |
| 09:12 | Cloudflare independently checks both workflows. |
| 15:42 and 16:18 | Cloudflare submits a dated owner close or Delivery check. GitHub checks for an existing report before starting. |

Only the 09:12 check may replace a failed 09:02 backup. It requires one failed first attempt, a known setup or validation failure and a skipped private execution step. Any active opening, ambiguous job history, cancellation, or previous 09:12 backup prevents replacement. The Worker never repeats a dispatch after an uncertain response. GitHub serializes runs by mode. A dispatch confirms submission only. Verify publication separately using the dated owner receipts.

Delivery starts close at 17:00 IST. Later scheduled checks look for the report and report a missing receipt without scanning. Historical replay remains separate.

## Verification and deployment

Run `node --test ops/opening-backup/worker.test.mjs` from the repository root. The tests use simulated GitHub replies. The owner release check also runs the pinned Python tests without private credentials.

Keep the existing `NSE_GITHUB_TOKEN` secret scoped to this repository with Actions read/write and metadata read permissions. Never commit the token. The Worker uses the bundled calendar if Contents returns HTTP 403 or 404. Redeploy the bundle after calendar changes. Verify the three cron expressions in `wrangler.toml`, the absence of public routes, and the secret binding after deployment. Retain the previous Worker version for rollback.
