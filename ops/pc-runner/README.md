# Hybrid desktop integration (staging only)

The existing private dashboard and Upstox bridge are unchanged. The desktop builds
as a Windows directory containing DailyScan.exe and Qt dependencies. It opens the
same private website and has AUTO, PC and CLOUD preference controls. Preferences
apply to the next lease, so no in-progress session is interrupted. AUTO prefers
the PC when acquiring the opening lease and allows the cloud to take over after
the PC heartbeat expires. The cloud may retain ownership until its session ends.

## Rollout and rollback

Keep the PC tasks disabled until the private cutover succeeds. The Python Windows
host is supported on Python 3.12 with pywin32, cryptography, Git, GitHub CLI and
India Standard Time. Run commands below with the installed venv from the
supervisor's ops/pc-runner folder. Never print or commit secrets.

1. Run `windows_host.py check`. This verifies the engine pin and import,
   task identities and actions, and PC authentication. It verifies encryption
   and read-back of a synthetic check file under pc-archive/checks on the fixed
   private repository. No actual market records are created. Protect the archive
   key separately from your Windows profile before relying on the backup.
2. Install the named CoordinatorBridge on the private portal and HybridDispatch
   on the existing opening-backup Worker. See share-key/bridge-entry.mjs and
   ops/opening-backup/dispatch-entry.mjs. Preserve the active bundled dashboard,
   login, storage, observability and cron settings. The live portal includes
   additional dashboard logic. Never replace it with the bare GitHub template.
   Keep public Worker subdomains and preview URLs disabled. The default
   portal route never accepts a caller-supplied flag for coordinated access.
   The dispatch service reuses the existing private Actions credential in place.
3. Deploy the existing coordinator with wrangler.bound.jsonc after both private
   service exports exist. This configuration installs the five-minute checks
   with scanning disabled. The unbound wrangler.jsonc is only for first setup.
   Verify the production workflow pin and check that no old run is active.
   After merging, dispatch hybrid-cloud.yml with mode status on professional-upgrade.
   This uses only the cloud credential and checks both service bindings and
   private storage without a scan. Require connected=true. Verify the dashboard
   and both strategy views. Preserve the current Worker version IDs for rollback.
4. Outside market hours, set DAILY_SCAN_HYBRID_ACTIVE=yes in GitHub Actions.
   The old scheduled and backup calls will skip the owner scan. Check that no
   previous job is still running. Set HYBRID_ONLY=yes on the private portal to
   block direct scan publications while retaining state, research and news.
   Deploy the bound coordinator with HYBRID_ACTIVE=yes. Run status again and
   require enabled, exclusive, ready and connected with no active lease.
   Use `windows_host.py activate` on the PC. It verifies the gates, sets AUTO
   and enables all four tasks. Confirm the next live receipt and report inventory.
5. To roll back, run `windows_host.py deactivate`, disable the coordinator via
   wrangler.bound.jsonc (HYBRID_ACTIVE=no), wait for any active job to finish,
   then set portal HYBRID_ONLY=no and GitHub DAILY_SCAN_HYBRID_ACTIVE=no.
   Verify the original cloud workflow is eligible and the portal still works.
   Do not run two independent publishers.

The PC must be awake, signed in and online. A missing heartbeat expires after
90 seconds. A cloud request can follow on a five-minute check, with additional
GitHub queue time. In AUTO a running cloud lease finishes before the PC can
resume. The PC sync runs weekdays at 22:00 IST and retries any unverified files
on its next run. The calendar deliberately stops at the end of 2026 pending
a verified replacement. New scans cannot start at or after 17:00 IST.

## Yahoo Finance reference during repeated Upstox limits

After two separate upstream candle throttles in the shared backoff sequence, the
coordinator marks a rate-limited WAIT for the private dashboard. A parallel
429, a duplicate receipt, a local quota hold and a non-feed WAIT cannot raise
the count. The marker expires with the pause. A healthy result removes it.

In Overview, use **Open Yahoo file** to select your own export up to 1 MB.
The panel accepts Yahoo portfolio CSV with Symbol, Current Price, Date and Time
columns (NSE .NS symbols, INR prices, YYYY-MM-DD or MM/DD/YYYY, IST times),
or Yahoo quoteResponse JSON with NSE, INR and regular-market timestamps.
Only select a CSV exported in India time. It has no independent time zone
metadata. This panel ignores holdings and other portfolio columns.

With browser file handles the page re-reads the selected file once per minute
during qualifying outages that day. The file must receive updated data from
an authorized source. Other browsers require selecting an updated export.
Use **Disconnect file** or reload to forget the selection. The page makes
no automated requests to Yahoo. Keep this separate from the Upstox engine,
signals, learning, reports and scan success counts.

Intraday quotes expire at five minutes. Delivery accepts same-day quotes
from 15:30 up to 16:10 IST during the 16:10 to 17:00 reporting window.
The private portal uses the ownerDisplayContext helper in
`ops/portal-display-context.mjs`. Keep the deployed portal's other transforms
and bindings intact when updating the helper.

## Local verification

Run `python -B -m unittest -v test_hybrid_runner test_nightly_sync test_windows_host` and
`node --test coordinator.test.mjs integration.test.mjs pages-gateway/gateway.test.mjs` from this folder. The Windows CI build
does not use owner secrets and the artifact is a private test build, not an
installed or signed executable. The live dashboard will continue using its
existing cloud runner until the above cutover is tested.

Windows uses NTFS ACLs, not POSIX mode bits. The pinned engine's owner-only mode-bit test is Linux-specific; leave the immutable engine unchanged. The Windows setup protects the state directory with explicit current-user and SYSTEM permissions and checks that ACL before each active scan or sync. Run Test-PrivateState.ps1 to test the equivalent Windows permission check in an isolated temporary folder.

For Windows systems that prohibit PowerShell scripts, the separate Python Windows host uses pywin32 for NTFS ACLs and Windows DPAPI. Install pywin32 in the engine venv, use windows_host.py test and then prepare. This does not modify execution policy. The Python host can configure the coordinator and run authorized commands after cutover; the register command creates four disabled tasks using Windows Task Scheduler COM. Use test-tasks to verify isolated disabled tasks that are removed after testing. Enable only at coordinated cutover.

The bootstrap command generates independent credentials locally, validates the private repo ID, writes only coordinator PC_KEY/CLOUD_KEY and the matching GitHub cloud secret/neutral origin, and saves PC and archive keys using DPAPI. It does not publish or enable scans. Do not share the key material. Archive key recovery needs a separate owner-controlled backup before activation.
