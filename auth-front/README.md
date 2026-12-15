# NSE PRO Screener sign-in front page (staging only)

This is an isolated design, not a live access restriction. Open `index.html` locally for a non-interactive preview. The two authentication entry routes are intentionally not implemented here. Do not publish this file in place of the scanner until real sessions and access controls pass the cutover checks.

Integration contract:
- `/auth/google` starts the auth provider's Google flow on the server. If emailed-code verification is mandatory for Google sign-ups, require the configured OTP step before granting any viewing session; a Google redirect by itself is not sufficient.
- `/auth/email` starts the provider's email-code flow. No SMS or payment method. Verify the provider and account plan before activation. Apply a Gmail-only rule server-side if that is the intended readership restriction; never assume a typed email is verified.
- Issue a secure, HttpOnly same-origin session only after successful verification. Require it on the dashboard, snapshot, generated PDFs and other protected data; never fall back to their public GitHub URLs in the protected app.
- Move future published data to private storage before turning off the old public Pages entry. Previously public copies cannot be recalled. Verify signed-out requests and report URLs are denied, sign in end-to-end with both supported methods, and verify the scanner still updates before switching production. Keep the current scanner and schedule unchanged while testing.
