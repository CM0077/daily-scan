# Private deployment

The private installation runs its scheduled jobs from `.github/workflows`. The owner and receipt workflows must use the same tested engine revision. Keep the independent research revision separate. The files in `ops/workflow-templates` are for a new installation only. Copying a template over a live job can remove the pinned engine, stored-report recovery and site configuration.

### Schedule in IST

| Job | Primary | Backup and retry |
| --- | --- | --- |
| Intraday session | 08:49 runner startup | 09:12 Cloudflare opening check |
| Intraday PDF | 15:34 | 15:42 Cloudflare check and 15:57 retry |
| Delivery | 16:10 | 16:18 Cloudflare check and 16:42 retry |

On verified trading days, the runner checks 63 five-minute slots from 09:20 through 14:30. Audit older sessions against their saved plans. No new stock scans may start at or after 17:00. The production close job can recover a missing report from a completely acknowledged session with no BUY outcomes to resolve. It leaves experimental results unmeasured when prices are unavailable. The standalone template has no such recovery path and stops all feed jobs at the cutoff.

Keep the publishing secret in the private installation. Never log response bodies or upload runtime artifacts. The news job prefers the private editorial edition for eight hours. After that, it checks official releases from the RBI, India's Press Information Bureau, the Federal Reserve and the US Energy Information Administration. The public reader has no publishing credential. Only the final upload step receives it.

A partial edition lists at most four qualifying releases from the last 37 hours, each newer than the editorial check. Stories keep the official publication times. A quiet check leaves the last edition and its timestamp intact. A source outage logs a warning. A complete outage fails the job without replacing the edition. The manual **Check official sources without publishing** option only tests the public readers. News never supplies scanner prices.

## Existing production deployment

The production Pages project is a proxy. Its `BACKEND` service binding points to the `daily-scan-private-portal` Worker. The portal Worker serves the private KV dashboard template and applies production-specific UI changes. The repository HTML and the Pages Direct Upload bundle below are not the current production artifact.

For maintenance, verify the target and active Worker revision in Cloudflare, preserve the Pages proxy and its bindings, and reconcile the patch with the actual active source before deploying. Keep the previous Worker version available for rollback. Verify the signed-in dashboard, both strategy views, and a real PDF preview after the release. Do not change access, data bindings, or schedules as part of a dashboard-only fix.

## Standalone installation only

The following steps are for a new standalone installation, not an update to the existing production Pages project.

### Worker

1. Bind private KV as `PRIVATE` and D1 as `ACCESS_DB`. Set `SITE_ORIGIN` to the exact HTTPS origin without a trailing slash and `ENABLE_ACCESS` to `yes`. Set independent 32-byte base64url secrets for `ACCESS_SESSION_SECRET` and `PUBLISH_TOKEN`. The latter matches the runner publishing secret. Configure `UPSTOX_ANALYTICS_TOKEN` only on the server.
2. Apply `share-key/schema.sql` to D1. Run `python share-key/provision.py USERNAME` in a private terminal. Save the password in a password manager and apply only the printed SQL in D1. Repeating this process replaces the only account and invalidates all its sessions. Disable any prior accounts when migrating.
3. Run `python share-key/build.py /tmp/site.zip`. Deploy the archive to the bound Pages project using Direct Upload with advanced mode. This archive contains only the worker and an inert fallback page. Verify the login screen, access denial before sign-in, both dashboard views and the report preview.
4. Confirm receipt checks and feed availability before relying on the display. Calendars outside verified years fail closed. The optional backup is documented under [opening backup](ops/opening-backup/README.md).

The owner data store uses the dedicated `owner-upstox/` prefix. An optional editorial edition is read from `market-impact.json`. An unavailable edition is reported as such. No alternate quote service is used.
