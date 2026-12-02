# SR Installment — Railway deployment

This repository packages the private admin console, Express API, PostgreSQL schema,
and the supplied LockGuard Agent HTML frontend at `/agent-app.html`. The database
starts empty; no customer, device, payment, or demo-login records are inserted.

## Deploy

1. Use one application service for this repository and add a PostgreSQL service.
   Do not create a separate Railway service for every pnpm workspace package:
   the root `Dockerfile` builds the SR Installment admin and API together.
2. Set the variables listed below on the application service. Use the PostgreSQL
   service's generated `DATABASE_URL`; do not commit it to this repository.
3. The API startup uses the guarded empty-database bootstrap and safe schema
   setup scripts before starting the API:

   ```sh
   pnpm --filter @workspace/api-server run start
   ```

   The command uses the application service's `DATABASE_URL`. On an empty
   database, the bootstrap applies the committed migrations while holding a
   PostgreSQL advisory lock. If Drizzle's migration ledger already exists, it
   resumes any pending migrations. On a complete legacy schema without that
   ledger, it leaves existing tables and data in place, then applies the safe
   additive setup scripts. An untracked partial schema is rejected rather than
   overwritten. Do not configure a second pre-deploy migration command for
   this service.
4. Configure the app service to build from the repository root with `Dockerfile`.
   The app reads Railway's `PORT` and uses `/api/healthz` for its health check.
5. Set `PUBLIC_APP_URL` to the full HTTPS Railway domain and redeploy so enrollment
   instructions use the public endpoint.

## LockGuard APK download

- Place the signed release APK at
  `artifacts/instashop-finance/public/LockGuardAgent.apk`, then commit and push it
  to `main`. The Railway Docker build copies Vite's public files into the API
  server's static directory.
- The file is served as a download at `/LockGuardAgent.apk`. Until the file is
  included in a deployment, that exact URL returns 404 instead of the admin
  app's HTML page.
- To read the signing-certificate fingerprint after adding the APK, run:

  ```sh
  apksigner verify --print-certs artifacts/instashop-finance/public/LockGuardAgent.apk
  ```

  Use the `Signer #1 certificate SHA-256 digest` value. This is the signing
  certificate fingerprint, not the SHA-256 hash of the APK file itself.

## Required Railway variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Railway PostgreSQL connection string |
| `ADMIN_LOGIN_EMAIL` | The single administrator email used to sign in and receive admin notices |
| `ADMIN_LOGIN_PASSWORD` | The single administrator password; keep it in Railway's secret variables |
| `SESSION_SECRET` | At least 32 characters used to sign private session cookies; keep it secret |
| `PUBLIC_APP_URL` | Full HTTPS public domain, without a trailing slash |
| `SHOP_TIMEZONE` | Calendar timezone used to evaluate installment due dates; defaults to `Asia/Karachi` |

Only the configured email/password pair can sign in. There is no Google login,
public sign-up, or in-app password reset; update `ADMIN_LOGIN_PASSWORD` in
Railway when the password must change. Changing from the previous Clerk login
means old Clerk accounts no longer work; set the three administrator/session
variables before using the new login. Do not put the password or session secret
in frontend variables or commit them to the repository.

## Email delivery

Automatic email delivery is intentionally disabled until both values are configured:

- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL` — an address on a domain verified in Resend

Optional branding/contact values: `SHOP_NAME`, `SHOP_EMAIL`, and `SHOP_PHONE`.
The administrator can enable email OTP in Profile after both Resend values are
configured. Sign-in codes expire after 10 minutes and are stored only as
keyed hashes until they are used or expire.
Customer/admin message templates remain server-side for automatic payment,
confirmed device-lock, new-device, overdue, and release notices. The admin
console does not expose a template library, preview, or manual-send page.
Unconfigured email is recorded as not sent rather than silently pretending
delivery succeeded.

## Customer reminder delivery

Email reminders use the Resend variables above. SMS reminders require all three
Twilio variables on the application service:

- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_FROM_NUMBER`

The API checks reminders every minute and sends each selected channel once on
the reminder due date only when that channel's customer consent is recorded.
Delivery status and confirmed failures appear in the admin Reminders section.
Only confirmed failures can be retried automatically from the interface;
ambiguous provider timeouts require manual review to avoid duplicate messages.

## Device-lock enforcement boundary

The backend creates installment schedules and queues lock, unlock, and release
commands. A command is only shown as applied after a device agent checks in and
acknowledges it. **This repository does not include a signed Android Device Owner
agent APK or the Android provisioning implementation.** The supplied LockGuard
HTML is preserved separately and is only a frontend; it and the API alone cannot
restrict a customer's phone. A separately built, signed,
and properly provisioned Android Device Policy Controller is required before
remote locking can work on real phones. Until that is installed and enrolled,
device actions remain unavailable or queued and must not be represented as
actually applied.

## Operations

- Health: `GET /api/healthz`
- The due-date/grace worker runs in the API process and checks on a one-minute
  interval.
- New empty databases are initialized by the guarded startup bootstrap.
  Intentional schema changes still require a reviewed migration; do not use
  `drizzle-kit push` or schema-push commands against production.
- Use the app's audit/activity and email-log views when reconciling shop records.

This package is a Railway-deployable admin/API foundation, not a ready-to-install
phone-lock product. Real-device enforcement requires the separate Android agent
and a physical-device provisioning test before launch.
