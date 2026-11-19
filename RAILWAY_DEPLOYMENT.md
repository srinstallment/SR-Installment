# InstaShop Business Suite — Railway deployment

This repository packages the private admin console, Express API, PostgreSQL schema,
and the supplied LockGuard Agent HTML frontend at `/agent-app.html`. The database
starts empty; no customer, device, payment, or demo-login records are inserted.

## Deploy

1. Use one application service for this repository and add a PostgreSQL service.
   Do not create a separate Railway service for every pnpm workspace package:
   the root `Dockerfile` builds the InstaShop admin and API together.
2. Set the variables listed below on the application service. Use the PostgreSQL
   service's generated `DATABASE_URL`; do not commit it to this repository.
3. Before the first deploy, run the schema migration once from the repository root
   with the Railway database URL available in the shell:

   ```sh
   pnpm install --frozen-lockfile
   pnpm --filter @workspace/db run migrate
   ```

   The migration creates empty tables only. It does not load sample records.
4. Configure the app service to build from the repository root with `Dockerfile`.
   The app reads Railway's `PORT` and uses `/api/healthz` for its health check.
5. Set `PUBLIC_APP_URL` to the full HTTPS Railway domain and redeploy so enrollment
   instructions use the public endpoint.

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
public sign-up, or password-reset page. Changing from the previous Clerk login
means old Clerk accounts no longer work; set the three administrator/session
variables before using the new login. Do not put the password or session secret
in frontend variables or commit them to the repository.

## Email delivery

Automatic email delivery is intentionally disabled until both values are configured:

- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL` — an address on a domain verified in Resend

Optional branding/contact values: `SHOP_NAME`, `SHOP_EMAIL`, and `SHOP_PHONE`.
Customer/admin message templates remain server-side for automatic payment,
confirmed device-lock, new-device, overdue, and release notices. The admin
console does not expose a template library, preview, or manual-send page.
Unconfigured email is recorded as not sent rather than silently pretending
delivery succeeded.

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
- Migrations are manual by design; do not run schema-push commands automatically
  at production startup.
- Use the app's audit/activity and email-log views when reconciling shop records.

This package is a Railway-deployable admin/API foundation, not a ready-to-install
phone-lock product. Real-device enforcement requires the separate Android agent
and a physical-device provisioning test before launch.
