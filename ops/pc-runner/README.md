# Hybrid desktop integration (staging only)

The existing private dashboard and Upstox bridge are unchanged. The desktop builds
as a Windows directory containing DailyScan.exe and Qt dependencies. It opens the
same private website and has AUTO, PC and CLOUD preference controls. Preferences
apply to the next lease, so no in-progress session is interrupted. AUTO prefers
the PC when acquiring the opening lease and allows the cloud to take over after
the PC heartbeat expires. The cloud may retain ownership until its session ends.

## Before activation

- Verify CI, launch the Windows build and test with a mock coordinator. Install
  the disabled tasks on the actual Windows PC. The installer needs Git,
  Python 3.12, GitHub CLI authenticated to the private repository and IST.
- Deploy coordinator.mjs in a separate Worker using a named Durable Object
  binding COORDINATOR (class Coordinator), SQLite DO migration and service
  binding BACKEND to the private owner bridge. Set BRIDGE_ORIGIN to the exact
  existing private origin and bind BACKEND exclusively to the named internal CoordinatorBridge entrypoint (requires a reviewed portal change), verified
  2026 holidays from the pinned engine, distinct random PC_KEY and CLOUD_KEY,
  plus a narrowly scoped private-repository Actions dispatch credential.
  Do not enable HYBRID_ACTIVE yet. Configure a five-minute cron trigger.
  There is intentionally no automatic deployment workflow. The supplied wrangler.jsonc is an inert private-only staging configuration with a SQLite migration, no routes, no backend service binding, no cron and no secrets; it cannot publish live. Deploy it only after checking the Cloudflare account and confirming no additional charges.
- Update and verify the official calendar before 2027. Unverified years stop
  scanning. No market scans after 17:00 IST. Closing and delivery retry only
  within their approved windows.
- Provision private pc-archive branch and independent 32-byte Fernet key
  (44-character URL-safe base64), securely back up the key outside GitHub.
  Setup stores PC and archive credentials using Windows user-scoped DPAPI.
  GitHub receives encrypted acknowledged snapshots only, not credentials.
  Archive uploads have not been exercised against the real private repository.
- Stage an authenticated integration test of read, state, result and PDF receipt
  through the coordinator against a separate mock/test backend. Perform a
  rehearsal of a network loss, offline PC, and cloud dispatch latency.
- Coordinate cutover outside the market window: disable legacy direct
  publishers and independent legacy dispatchers, revoke their old publish
  authorization and provision the new proof solely in the coordinator.
  Make sure research/other publishers have separately scoped authorization
  or equivalent protected routes. Enable the new workflow flag and coordinator
  cron only after verifying the old scanner cannot bypass the lease. Activate
  the Windows marker and tasks, then select AUTO. No cutover is implemented here.
- If anything fails, disable new tasks/cron, remove marker, restore the reviewed
  original cloud publisher and verify the production endpoint.
- A PC cannot scan when asleep, logged out or offline; cloud dispatch latency
  may leave a gap. Neither runner guarantees a trading result. No orders are placed.

## Local verification

Run `python -B -m unittest -v test_hybrid_runner test_nightly_sync` and
`node --test coordinator.test.mjs` from this folder. The Windows CI build
does not use owner secrets and the artifact is a private test build, not an
installed or signed executable. The live dashboard will continue using its
existing cloud runner until the above cutover is tested.

Windows uses NTFS ACLs, not POSIX mode bits. The pinned engine's owner-only mode-bit test is Linux-specific; leave the immutable engine unchanged. The Windows setup protects the state directory with explicit current-user and SYSTEM permissions and checks that ACL before each active scan or sync. Run Test-PrivateState.ps1 to test the equivalent Windows permission check in an isolated temporary folder.

For Windows systems that prohibit PowerShell scripts, the separate Python Windows host uses pywin32 for NTFS ACLs and Windows DPAPI. Install pywin32 in the engine venv, use windows_host.py test and then prepare. This does not modify execution policy. The Python host can configure the coordinator and run authorized commands after cutover; the register command creates four disabled tasks using Windows Task Scheduler COM. Use test-tasks to verify isolated disabled tasks that are removed after testing. Enable only at coordinated cutover.

The bootstrap command generates independent credentials locally, validates the private repo ID, writes only coordinator PC_KEY/CLOUD_KEY and the matching GitHub cloud secret/neutral origin, and saves PC and archive keys using DPAPI. It does not publish or enable scans. Do not share the key material. Archive key recovery needs a separate owner-controlled backup before activation.
