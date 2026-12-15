# Key-only access, staging

This serves protected copies only: never publish protected HTML, quotes, logs or reports as static Pages assets or fall back to GitHub raw URLs. No credentials are committed. Run `node --test share-key/worker.test.mjs`.

Pages build command: `sh share-key/build-pages.sh`; output: `share-key/pages-output`. Bind private KV as `PRIVATE` and a dedicated D1 database as `ACCESS_DB`; apply `schema.sql`. Set exact HTTPS `SITE_ORIGIN`, `ENABLE_ACCESS=yes`, and encrypted secrets `ACCESS_KEY` (six random case-sensitive ASCII letters/digits) and `ACCESS_SESSION_SECRET` (independent random 32-byte base64url secret, no padding). Use isolated sample data before provisioning live data. Out-of-origin requests and missing bindings fail closed. Use same-origin HTML, JSON and PDFs only, with logout at `POST /logout`. Browser sessions expire after four hours; rotation invalidates existing sessions.

The deployed GitHub Pages screener and public GitHub data are unchanged by this branch. Live cutover requires redirecting the scanner's data and report publishing to private storage, verifying a real scan, and retiring the old public publishing paths. Previously public copies cannot be recalled. Do not make the existing repository private or change its Actions schedule as part of this staging deployment.
