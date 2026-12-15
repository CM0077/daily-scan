# Key-only access, staging

This serves protected copies only: never publish protected HTML, quotes, logs or reports as static Pages assets or fall back to GitHub raw URLs. No credentials are committed. Run `node --test share-key/worker.test.mjs`.

Pages build command: `sh share-key/build-pages.sh`; output: `share-key/pages-output`. Bind private KV as `PRIVATE` and a dedicated D1 database as `ACCESS_DB`; apply `schema.sql`. Set exact HTTPS `SITE_ORIGIN`, `ENABLE_ACCESS=yes`, and encrypted secrets `ACCESS_KEY` (six random case-sensitive ASCII letters/digits or seven random digits as a PIN; enter a fresh value directly into Cloudflare, not in chat or source) and `ACCESS_SESSION_SECRET` (independent random 32-byte base64url secret, no padding). Use isolated sample data before provisioning live data. Out-of-origin requests and missing bindings fail closed. Use same-origin HTML, JSON and PDFs only, with logout at `POST /logout`. Browser sessions expire after four hours; rotation invalidates existing sessions.

The deployed GitHub Pages screener and public GitHub data are unchanged by this branch. Live cutover requires redirecting the scanner's data and report publishing to private storage, verifying a real scan, and retiring the old public publishing paths. Previously public copies cannot be recalled. Do not make the existing repository private or change its Actions schedule as part of this staging deployment.

## Invite-only username and PIN
Use `ENABLE_PIN_ACCOUNTS=yes` to disable shared-key login. Do not set `ACCESS_KEY` in this mode. Add an independent 32-byte base64url encrypted `OWNER_TOKEN`, never exposed to the frontend or scanner, then apply the D1 schema. Only a database-listed, enabled username can receive a PIN. Use lowercase letters, numbers, underscores or hyphens, starting with a letter (3–32 characters). For example, as the database owner:
```sql
INSERT INTO access_users (username) VALUES ('viewer_example');
```
From a private local terminal, run `python share-key/issue_pin.py viewer_example --origin https://YOUR-PROTECTED-HOST.pages.dev` and enter the owner token in the hidden prompt. Give the PIN to the intended viewer privately. The PIN is shown only to the issuer, expires after 20 minutes, works once, and locks after five wrong attempts. The browser can remember an approved username for up to 30 days; the reusable password itself does not expire. Reissuing a PIN or disabling a username revokes its existing sessions. Never include a live PIN in a repo commit, workflow output, or sample data. Keep preview hostname(s) blocked.

### Reusable passwords
After adding a username to the D1 allowlist, issue a unique reusable password once:
`python share-key/issue_pin.py viewer_example --password --origin https://scan-k7m4q9.pages.dev`.
A cryptographically random 22-character password is issued directly to the owner only and is not stored in plaintext. It can be used repeatedly until the owner resets it or disables the account. Issuing a new password invalidates that user's previous password, PIN and sessions. Logout revokes the current account session without changing the password. Store the password in a password manager and share it only with that user. Accounts already using reusable passwords cannot bypass them using a newly issued short PIN.
For existing D1 installations apply `ALTER TABLE access_users ADD COLUMN password_tag TEXT;` and `ALTER TABLE access_users ADD COLUMN password_salt TEXT;` once, before deploying this Worker version. New installs use the current schema.
