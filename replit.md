# SR Installment

A private installment-management console and API for SR Installment's customers, financed devices, repayment schedules, and email notifications.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — sync schema to the development database only
- `pnpm --filter @workspace/db run migrate` — apply committed migrations to a new/production database
- Required environment: see `.env.example`; never commit real values

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild API bundle and Vite frontend

## Where things live

- `artifacts/instashop-finance` — admin console, forms, device status, installments, and settings
- `artifacts/api-server` — environment-credential administrator API, token-protected agent API, private email delivery, and due-date worker
- `lib/api-spec/openapi.yaml` — API contract source of truth
- `lib/db/src/schema` — PostgreSQL tables; `lib/db/drizzle` — committed migrations
- `RAILWAY_DEPLOYMENT.md` — Railway variables, deployment and agent limitations

## Architecture decisions

- No demo customers, devices, payment records, or demo login are seeded.
- Administrator sign-in uses only the server-configured email/password and a signed session cookie; there is no social login or public registration.
- Email message templates stay server-side for automatic notifications and must not be exposed in the admin UI or manual template endpoints.
- Preserve the supplied LockGuard Agent HTML exactly as received; keep it separate from admin UI changes.
- Device commands stay queued until the authorized agent reports whether each command was applied.
- Production database migrations are manual; do not run schema changes automatically on startup.
- Physical phone locking requires a separately built and provisioned Android Device Owner agent; the web console/API alone cannot lock a phone.

## Product

The admin console manages customer contact records, financed-device installment schedules, payments, device enrollment tokens, command queues, activity, and settings.

## User preferences

Keep changes limited to the SR Installment product and avoid unrelated repository work.

## Gotchas

- Set `ADMIN_LOGIN_EMAIL`, `ADMIN_LOGIN_PASSWORD`, and a `SESSION_SECRET` of at least 32 characters before administrator access can work.
- Email sending requires both `RESEND_API_KEY` and `RESEND_FROM_EMAIL`.
- Do not describe a queued remote action as applied until the agent confirms it.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
