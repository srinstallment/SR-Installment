# LockGuard Agent — Android source

This is a native Kotlin Android project for customer-financed devices enrolled
with informed customer consent. It is separate from the admin website.

## Included

- Dark navy LockGuard status screen and HTTPS server configuration.
- One-time enrollment using the existing API:
  - `POST /api/agent/enroll`
  - `POST /api/agent/check-in`
  - `POST /api/agent/commands/{commandId}/result`
- Device token encrypted with Android Keystore before local storage.
- Per-device offline recovery seed encrypted by the server at rest and in
  Android Keystore on the phone. The admin can issue the current six-digit
  HMAC-SHA256 PIN from the Devices page; it expires at the end of its
  15-minute time window, can be accepted once per window, and grants a
  temporary 30-minute local unlock without changing payment status.
- Shop name, Easypaisa/JazzCash accounts, bank details, support phone, and
  payment instructions managed in Admin > Settings and refreshed at check-in.
- WorkManager check-in on reboot/app update and every 30 minutes.
- Cached due-date/grace-period evaluation while offline, using last server time
  plus monotonic elapsed time when available.
- Visible status notification and lock screen for a server lock command.
- Consent notice before applying Device Owner restrictions.
- Release command clears the app's uninstall block, factory-reset/safe-boot
  restrictions, and Lock Task allowlist.

## Open and build

1. Open this `android-lockguard-app` folder in Android Studio.
2. Install Android SDK Platform 35 and JDK 17 when Android Studio requests them.
3. Change `DEFAULT_SERVER_URL` in `app/build.gradle.kts` to the HTTPS origin of
   your deployed API (no trailing slash), or set it in the app's Configure
   Server URL screen.
4. Build with **Build > Build APK(s)**. Sign a release APK with your own
   Android signing key; never commit the keystore or its passwords.

The project includes a GitHub Actions workflow at
`.github/workflows/android-apk.yml` that builds and uploads a debug APK when
you run it manually or update this folder. The workflow uses Gradle 8.9 and
JDK 17. For Android Studio, install Gradle 8.9 if it asks for a local Gradle
distribution. The debug APK is for testing; sign a release APK with your own
Android signing key, and never commit the keystore or its passwords.

## Provisioning and customer consent

Device Owner mode cannot be enabled by an ordinary APK install. For a test
device, factory reset it, install the APK during initial setup, and provision
the app as Device Owner using Android's supported QR provisioning flow or an
authorized ADB test setup. Do not provision a customer's phone without their
written agreement and a clear explanation of the lock, restrictions, data
handling, payment dispute, and release process.

After provisioning, open the app, review the on-device notice, and accept only
with the customer's agreement. The policy restrictions are not applied before
that acceptance.

## Server configuration and limitations

- The server must keep `SESSION_SECRET` stable and at least 32 characters.
  It is used with a separate purpose-derived key to encrypt device recovery
  seeds in the database. Rotating it makes existing encrypted seeds
  unreadable, so affected devices must be re-enrolled.
- Offline PINs use the server-provisioned per-device seed and the current
  15-minute time window. The app protects the seed at rest with Android
  Keystore, limits failed attempts, and permits one local unlock for 30
  minutes. If the phone has not received its seed during enrollment/check-in,
  the offline PIN cannot be verified. The phone's time must also be reasonably
  accurate after reboot; Android cannot guarantee tamper-proof time offline.
- Payment-account details are saved in the admin settings page and delivered
  to each device at its next authenticated check-in. They remain cached on the
  phone for offline viewing.
- The existing release command clears restrictions and uninstall blocking.
  Android does not guarantee that a Device Owner app can remove its own
  Device Owner enrollment or self-uninstall in-app. Complete the platform's
  authorized Device Owner removal/reprovisioning step after payoff; do not
  promise one-tap self-removal.
- Offline due-date enforcement relies on cached server data and device time.
  Android app code alone cannot make wall-clock time tamper-proof across all
  reboots. Treat it as a fallback, not authoritative payment accounting.

The existing server does not provide Firebase push in this contract, so the
agent checks in on app launch, manually, on reboot, and on a 30-minute periodic
schedule. WorkManager timing is best-effort and can be delayed by Android
battery management.

## Security notes

- All API calls require HTTPS; cleartext traffic is disabled.
- Never put admin passwords, signing keys, offline master secrets, or private
  signing keys in this project.
- The IMEI is entered by an authorized shop operator/customer during setup and
  sent only to the configured HTTPS API. The app does not request broad phone
  state permissions to read it.
- Review and test behavior on the exact Android versions and device models
  being sold before enrolling customer devices.
