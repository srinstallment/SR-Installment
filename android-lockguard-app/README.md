# LockGuard Agent — Android source

This is a native Kotlin Android project for customer-financed devices enrolled
with informed customer consent. It is separate from the admin website.

## Included

- Dark midnight-navy SR Installment Device Guard status screen, security diagnostics,
  and HTTPS server configuration.
- One-time enrollment using the existing API:
  - `POST /api/agent/enroll`
  - `POST /api/agent/check-in`
  - `POST /api/agent/offline-release`
  - `POST /api/agent/commands/{commandId}/result`
- Device token encrypted with Android Keystore before local storage.
- Per-device offline recovery seed encrypted by the server at rest and in
  Android Keystore on the phone. The admin can issue the current six-digit
  HMAC-SHA256 PIN from the Devices page; it expires at the end of its
  15-minute time window, can be accepted once per window, and grants a
  temporary 30-minute local unlock without changing payment status.
- A separate permanent offline release password is generated for each financed
  device. The database stores its SHA-256 verifier and an AES-GCM encrypted
  copy; authenticated enrollment/check-in delivers it over HTTPS, and Android
  stores it encrypted with Android Keystore. The admin can reveal or copy it
  from Devices. The app verifies it offline with a constant-time hash compare,
  clears Device Owner restrictions, and queues a server release confirmation
  until a connection is available. It does not change the payment ledger.
- Shop name, Easypaisa/JazzCash accounts, bank details, support phone, and
  payment instructions managed in Admin > Settings and refreshed at check-in.
- WorkManager check-in on reboot/app update and every 30 minutes, with an
  additional best-effort check every minute while the agent screen is open.
- Cached due-date/grace-period evaluation while offline, using last server time
  plus monotonic elapsed time when available.
- Visible status notification and lock screen for a server lock command.
- Consent notice before applying Device Owner restrictions.
- Versioned consent is recorded in the server activity log when enrollment
  succeeds.
- After consent, the app applies reversible factory-reset, safe-boot, USB
  debugging, uninstall, and Lock Task restrictions while it remains enrolled.
- Admin temporary grace unlocks require a duration each time, do not change the
  payment ledger, and are cached for offline expiry.
- A fully-paid release command clears those restrictions and asks Android to
  clear Device Owner status before the app reports release to the server.
- The permanent offline release password can also release Device Owner controls
  without a live connection. Only disclose it after payoff and keep the app
  installed until its queued release confirmation reaches the server.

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
  It is used with separate purpose-derived keys to encrypt device recovery
  seeds and offline release passwords in the database. Rotating it makes
  existing encrypted values unreadable, so affected devices must be
  re-enrolled or have credentials rotated.
- Offline PINs use the server-provisioned per-device seed and the current
  15-minute time window. The app protects the seed at rest with Android
  Keystore, limits failed attempts, and permits one local unlock for 30
  minutes. If the phone has not received its seed during enrollment/check-in,
  the offline PIN cannot be verified. The phone's time must also be reasonably
  accurate after reboot; Android cannot guarantee tamper-proof time offline.
- Payment-account details are saved in the admin settings page and delivered
  to each device at its next authenticated check-in. They remain cached on the
  phone for offline viewing.
- Device Owner removal is attempted with Android's `clearDeviceOwnerApp` only
  after the server authorizes release following full payoff. Android versions
  and manufacturers can differ; if the system refuses, the app restores its
  consented restrictions and reports the release failure for authorized
  manual handling. The app does not silently claim a completed release.
- Offline due-date enforcement relies on cached server data and device time.
  Android app code alone cannot make wall-clock time tamper-proof across all
  reboots. Treat it as a fallback, not authoritative payment accounting.

The server does not provide Firebase push in this contract. Admin lock and
unlock actions are queued and take effect after the agent checks in. A visible
agent screen checks about once a minute; background checks occur on app launch,
manually, on reboot, and on a 30-minute periodic schedule. Android battery
management can delay background work, so this is not an instant remote-lock
guarantee. When a lock arrives, the agent opens its visible Lock Task screen
and also locks the Android display; the shop can queue an unlock from Devices.

## Security notes

- All API calls require HTTPS; cleartext traffic is disabled.
- Never put admin passwords, signing keys, offline master secrets, or private
  signing keys in this project.
- The IMEI is entered by an authorized shop operator/customer during setup and
  sent only to the configured HTTPS API. The app does not request broad phone
  state permissions to read it.
- Review and test behavior on the exact Android versions and device models
  being sold before enrolling customer devices.
