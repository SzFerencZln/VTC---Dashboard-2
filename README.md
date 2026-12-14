# NorrFood Express VTC Dispatch

A self-hosted TruckersMP fleet dashboard and Windows delivery tracker for ETS2 and ATS.

## Cloudflare deployment

The live Worker uses D1 and serves its own dashboard and tracker downloads. It runs independently of the local server. Local data and password file changes do not sync.

In the existing Worker's Settings → Build, connect GitHub to the repository root, select production branch `main`, and enable automatic deployments. Use `npm test` as the build command and `npm run deploy` as the production deploy command. The build token needs Workers Scripts and D1 edit access. Disable non-production branch builds to keep previews away from the production database. After linking, check the deployed commit in Builds.

For manual deployment, run `npm ci`, `npx wrangler login`, `npm test`, then `npm run deploy`. Deployment applies outstanding D1 migrations before publishing the Worker. Keep migrations compatible with the previous release and never edit an applied migration.

For cloud registration receipts, verification and password recovery, set `npx wrangler secret put RESEND_API_KEY` and `npx wrangler secret put MAIL_FROM` with a verified Resend sender. Pending receipts retry every ten minutes. Local SMTP settings only affect the local server.

### Account security

On a new Worker, set `AUTH_FACTOR_KEY` once as a secret containing 32 cryptographically random bytes encoded as 64 lowercase hex characters. Keep this key stable across deployments. The local server creates its separate key in the private data directory as `factor.key`. Preserve it when moving an installation. Replacing the key prevents existing authenticator secrets from being decrypted.

Use Settings to verify your Gmail address before relying on password recovery. A reset invalidates browser sessions and unpairs the tracker. It leaves two-factor authentication enabled. Keep the single-use 2FA recovery code offline. Using it together with your password disables 2FA, signs out previous sessions and lets you enroll again.

Pair trackers from the live URL after old deliveries finish uploading. Use the same Windows account and close both games before running setup. The cloud fleet has independent tracker keys.

## Start the dashboard locally

Install Node.js 24 or later, run `npm ci`, then run `npm start` in this directory. Open **http://127.0.0.1:47821**. Use this same URL when pairing a tracker on the server PC.

## Registration emails

Copy [.env.example](.env.example) to `.env` in the project folder. Enter your mail provider's SMTP settings privately and restart the server. Use port 465 for implicit TLS or 587 for STARTTLS. The sender defaults to SMTP_USER. Set SMTP_FROM if your provider requires a different verified sender.

The receipt confirms submission. Admin approval is still required. Without SMTP, registration continues and receipts remain queued while registrations are pending. Failed sends retry every minute. A receipt does not verify mailbox ownership.

Sign in as **admin** with the generated password in **data/admin-password.txt**. Alternatively, set **VTC_ADMIN_PASSWORD** (12+ characters) before starting with a new database. The admin is created server-side; the first public registration never becomes an admin. Keep the data directory private and outside any web server's static root.

To share with other drivers, run the server on an always-on host behind an HTTPS reverse proxy. Forward the public hostname to the local listener, set **VTC_HTTPS=1** for secure cookies, and give drivers the HTTPS address. **HOST**, **PORT**, and **VTC_DATA** override the bind address, port and persistent database directory. Stop the service before copying the whole data directory for a consistent backup.

## Fleet workflow

1. Drivers register and wait for an admin to approve their application. Admins can reject applications instead.
2. Approved drivers can submit a manual job with its route, cargo, kilometres and evidence. Only approved jobs count. An admin can compare the evidence with the delivery receipt before accepting or rejecting the entry.
3. Drivers can instead generate a personal token from the dashboard, download the Windows tracker and follow the [installation guide](tracker/README.md). Rotating a token invalidates its predecessor. Use a separate Windows user profile per driver.
4. Points equal approved delivery and free roam kilometres added together and rounded up once per total. Rank thresholds are Recruit (0), Driver (1,000), Senior Driver (5,000), Fleet Captain (15,000), and Roadmaster (50,000).

The tracker uses game telemetry, not a TruckersMP server attestation. Approval and retry protection prevent unreviewed manual entries and duplicate uploads; neither proves that a modified client is honest.

Run `npm test` to check registration, authorization, approvals, points, rank changes, token rotation, and delivery retry handling.

## Public form protection

The Cloudflare Worker uses a managed Turnstile widget for norrfood-express.com. Store TURNSTILE_SECRET as a Worker secret. The matching public site key is in public/app.js. Keep the two in sync. The standalone Node server is for local use and applies rate limits without Turnstile or pre-registration email checks.

New registrations and driver applications require a Gmail code before staff review. The code expires after 15 minutes. Each form allows three submissions per IP per hour, with a shared cap of three signup codes per Gmail mailbox per hour. Existing accounts keep their email verification state. Login challenges start after two failures. Five failed attempts block further attempts for the remainder of the 15-minute window. Recovery and verification emails are each limited to three requests per mailbox per hour. Admins can view seven days of aggregate counts under Reviews. Keep interactive browser challenges off the tracker API routes.
