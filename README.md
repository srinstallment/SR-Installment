# InstaShop Business Suite

Private installment-management admin app and API built for Railway. It includes
customer and financed-device records, scheduled installments, payment recording,
agent-enrollment tokens, a device-command queue, activity history, automatic
customer/admin email notifications, and the supplied LockGuard Agent frontend as
a separate unchanged HTML file at `artifacts/instashop-finance/public/agent-app.html`.
After deployment, it is available at `/agent-app.html`. The database is empty by default.

Start here:

- `RAILWAY_DEPLOYMENT.md` — Railway setup, required variables, migrations, and
  important device-agent limitations.
- `.env.example` — names of the variables to configure; contains no credentials.

The admin login accepts only the `ADMIN_LOGIN_EMAIL` and
`ADMIN_LOGIN_PASSWORD` values configured on the server. Set `SESSION_SECRET` to a
random value of at least 32 characters. No public sign-up or social login is
available. Customer/admin email templates are private to the API and are not
listed in the admin console.

**This package does not include a signed Android Device Owner agent.** Its API can
queue device actions, but real phones are not locked or released until a properly
provisioned Android agent is separately built, installed, enrolled, and confirms
the command.
