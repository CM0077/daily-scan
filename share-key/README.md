# Key-only access, staging

This serves protected copies only: never publish protected HTML, quotes, logs or reports as static Pages assets or fall back to GitHub raw URLs. No credentials are committed. Run `node --test share-key/worker.test.mjs`.

Pages build command: `sh share-key/build-pages.sh`; output: `share-key/pages-output`. Bind private KV as `PRIVATE` and a dedicated D1 database as `ACCESS_DB`; apply `schema.sql`. Set exact HTTPS `SITE_ORIGIN`, `ENABLE_ACCESS=yes`, and encrypted secrets `ACCESS_KEY` (six random case-sensitive ASCII letters/digits or seven random digits as a PIN; enter a fresh value directly into Cloudflare, not in chat or source) and `ACCESS_SESSION_SECRET` (independent random 32-byte base64url secret, no padding). Use isolated sample data before provisioning live data. Out-of-origin requests and missing bindings fail closed. Use same-origin HTML, JSON and PDFs only, with logout at `POST /logout`. Browser sessions expire after four hours; rotation invalidates existing sessions.

The deployed GitHub Pages screener and public GitHub data are unchanged by this branch. Live cutover requires redirecting the scanner's data and report publishing to private storage, verifying a real scan, and retiring the old public publishing paths. Previously public copies cannot be recalled. Do not make the existing repository private or change its Actions schedule as part of this staging deployment.

## Invite-only username and PIN
Use `ENABLE_PIN_ACCOUNTS=yes` to disable shared-key login. Do not set `ACCESS_KEY` in this mode. Add an independent 32-byte base64url encrypted `OWNER_TOKEN`, never exposed to the frontend or scanner, then apply the D1 schema. Only a database-listed, enabled username can receive a PIN. Use lowercase letters, numbers, underscores or hyphens, starting with a letter (3–32 characters). For example, as the database owner:
```sql
INSERT INTO access_users (username) VALUES ('viewer_example');
```
From a private local terminal, run `python share-key/issue_pin.py viewer_example --origin https://YOUR-PROTECTED-HOST.pages.dev` and enter the owner token in the hidden prompt. Give the PIN to the intended viewer privately. The PIN is shown only to the issuer, expires after 20 minutes, works once, and locks after five wrong attempts. An authenticated session lasts up to four hours. Reissuing a PIN or disabling a username revokes its existing sessions. Never include a live PIN in a repo commit, workflow output, or sample data. Keep preview hostname(s) blocked.
