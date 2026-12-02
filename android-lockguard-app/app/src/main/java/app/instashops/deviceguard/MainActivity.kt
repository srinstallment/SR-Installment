package app.instashops.deviceguard

import android.app.Activity
import android.app.AlertDialog
import android.Manifest
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.telephony.TelephonyManager
import android.os.Build
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter

class MainActivity : Activity() {
    private lateinit var prefs: AgentPrefs
    private lateinit var policy: DevicePolicyController
    private lateinit var statusValue: TextView
    private lateinit var dueValue: TextView
    private lateinit var graceValue: TextView
    private lateinit var syncedValue: TextView
    private lateinit var policyBanner: TextView
    private lateinit var bootloaderValue: TextView
    private lateinit var verifiedBootValue: TextView
    private lateinit var oemUnlockValue: TextView
    private lateinit var requiredPoliciesValue: TextView
    private lateinit var ownerValue: TextView
    private lateinit var frpValue: TextView
    private lateinit var tokenValue: TextView
    private lateinit var endpointValue: TextView
    private lateinit var locationSharingCard: LinearLayout
    private lateinit var locationSharingStatus: TextView
    private lateinit var locationSharingButton: Button
    private lateinit var configureButton: Button
    private lateinit var releaseButton: Button
    private lateinit var content: LinearLayout
    private var provisioningEnrollmentFlowStarted = false
    private var enrollmentPermissionRequested = false
    private val foregroundSyncHandler = Handler(Looper.getMainLooper())
    private val foregroundSyncPoll = object : Runnable {
        override fun run() {
            SyncScheduler.enqueueNow(this@MainActivity)
            foregroundSyncHandler.postDelayed(this, FOREGROUND_SYNC_INTERVAL_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = AgentPrefs(this)
        policy = DevicePolicyController(this)
        if (
            prefs.consentAccepted &&
            prefs.consentVersion != AgentPrefs.CONSENT_VERSION
        ) {
            prefs.consentAccepted = false
        }
        buildScreen()
        if (
            android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 8001)
        }
        if (prefs.enrollmentToken != null) {
            content.post { startProvisionedEnrollmentFlow() }
        } else if (!prefs.hasConfiguredServer) {
            showConfigureServer()
        }
    }

    override fun onResume() {
        super.onResume()
        if (
            prefs.consentAccepted &&
            prefs.consentVersion == AgentPrefs.CONSENT_VERSION &&
            policy.isDeviceOwner()
        ) {
            policy.applyConsentedPolicies()
        }
        SyncScheduler.schedule(this)
        SyncScheduler.enqueueNow(this)
        foregroundSyncHandler.removeCallbacks(foregroundSyncPoll)
        foregroundSyncHandler.postDelayed(foregroundSyncPoll, FOREGROUND_SYNC_INTERVAL_MS)
        refreshDetails()
        if (
            prefs.cachedStatus in setOf("Locked", "Lock Queued") &&
            !prefs.isOfflineUnlockActive()
        ) {
            openLockScreen()
        }
    }

    override fun onPause() {
        foregroundSyncHandler.removeCallbacks(foregroundSyncPoll)
        super.onPause()
    }

    private fun buildScreen() {
        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.rgb(10, 17, 40))
            setFillViewport(true)
        }
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(28))
        }
        scroll.addView(content)
        setContentView(scroll)

        val brandRow = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            orientation = LinearLayout.HORIZONTAL
        }
        val iconFrame = LinearLayout(this).apply {
            gravity = Gravity.CENTER
            background = rounded(Color.rgb(24, 46, 91), 16)
        }
        val icon = ImageView(this).apply {
            setImageResource(R.drawable.ic_device_guard)
            contentDescription = "Device protection"
        }
        iconFrame.addView(icon, LinearLayout.LayoutParams(dp(40), dp(40)))
        brandRow.addView(iconFrame, LinearLayout.LayoutParams(dp(48), dp(48)))
        val titles = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titles.setPadding(dp(12), 0, 0, 0)
        titles.addView(text("SR Installment Device Guard", 20f, Color.WHITE, true))
        titles.addView(text("Authorized Installment Protection", 12f, Color.rgb(165, 181, 210)))
        brandRow.addView(titles)
        content.addView(brandRow)

        val consent = card()
        consent.addView(text("CUSTOMER DEVICE MANAGEMENT", 11f, Color.rgb(245, 184, 68), true))
        consent.addView(spacer(8))
        consent.addView(text(
            "This app can apply a payment-status lock only after this device is provisioned as Device Owner and the customer accepts the management notice.",
            14f,
            Color.rgb(204, 215, 236),
        ))
        consent.addView(spacer(12))
        val consentButton = button(
            if (prefs.consentAccepted) "Management notice accepted" else "Review & accept management notice",
            Color.rgb(37, 99, 235),
        ) { showConsentNotice() }
        consent.addView(consentButton)
        content.addView(consent)

        val statusCard = card()
        val statusHeader = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        statusHeader.addView(text("DEVICE STATUS", 11f, Color.rgb(166, 182, 211), true), weightParams())
        statusValue = badge(prefs.cachedStatus)
        statusHeader.addView(statusValue)
        statusCard.addView(statusHeader)
        statusCard.addView(spacer(18))
        statusCard.addView(text("Next Installment Due", 13f, Color.rgb(178, 194, 222)))
        dueValue = text("—", 26f, Color.WHITE, true)
        statusCard.addView(dueValue)
        graceValue = text("Grace Period Until: —", 14f, Color.rgb(245, 184, 68), true)
        statusCard.addView(graceValue)
        statusCard.addView(spacer(9))
        syncedValue = text("Last Synced: Not yet", 12f, Color.rgb(166, 182, 211))
        statusCard.addView(syncedValue)
        content.addView(statusCard)

        val diagnostics = card()
        diagnostics.addView(text("SECURITY DIAGNOSTICS", 11f, Color.rgb(166, 182, 211), true))
        diagnostics.addView(spacer(12))
        policyBanner = text("", 12f, Color.rgb(245, 184, 68), true).apply {
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = rounded(Color.rgb(58, 47, 31), 12)
        }
        diagnostics.addView(policyBanner)
        diagnostics.addView(spacer(8))
        bootloaderValue = addDiagnosticRow(diagnostics, "Bootloader")
        verifiedBootValue = addDiagnosticRow(diagnostics, "Verified Boot")
        oemUnlockValue = addDiagnosticRow(diagnostics, "OEM unlocking")
        requiredPoliciesValue = addDiagnosticRow(diagnostics, "Required policies")
        ownerValue = addDiagnosticRow(diagnostics, "Device Owner Mode")
        frpValue = addDiagnosticRow(diagnostics, "FRP Protection")
        tokenValue = addDiagnosticRow(diagnostics, "Device Token")
        endpointValue = addDiagnosticRow(diagnostics, "Server Endpoint")
        content.addView(diagnostics)

        locationSharingCard = card()
        locationSharingCard.addView(text("LOCATION SHARING", 11f, Color.rgb(166, 182, 211), true))
        locationSharingCard.addView(spacer(7))
        locationSharingCard.addView(text(
            "While any installment remains unpaid, location sharing is required and cannot be turned off. The shop receives the latest available location during check-ins, not continuous tracking. Sharing becomes optional after payoff and stops when the device is released.",
            13f,
            Color.rgb(204, 215, 236),
        ))
        locationSharingStatus = text("", 12f, Color.rgb(166, 182, 211))
        locationSharingCard.addView(spacer(8))
        locationSharingCard.addView(locationSharingStatus)
        locationSharingButton = button("Enable location sharing", Color.rgb(38, 51, 74)) {
            showLocationSharingDialog()
        }
        locationSharingCard.addView(locationSharingButton)
        content.addView(locationSharingCard)
        locationSharingCard.visibility = View.GONE

        content.addView(button("Check In With Server Now", Color.rgb(37, 99, 235)) {
            doCheckIn()
        })
        configureButton = button("Configure Server URL", Color.rgb(38, 51, 74)) {
            showConfigureServer()
        }
        content.addView(configureButton)
        releaseButton = button("Release", Color.rgb(220, 38, 38)) {
            showReleaseDialog()
        }.apply { visibility = View.GONE }
        content.addView(releaseButton)

        val footer = text(
            "Management restrictions are applied only after explicit on-device acceptance. Contact the shop if payment status is incorrect.",
            11f,
            Color.rgb(130, 149, 180),
        ).apply { gravity = Gravity.CENTER; setPadding(dp(8), dp(14), dp(8), 0) }
        content.addView(footer)
    }

    private fun refreshDetails() {
        statusValue.text = prefs.cachedStatus.uppercase()
        statusValue.background = rounded(statusColor(prefs.cachedStatus), 16)
        val dueDate = parseDate(prefs.nextDueDate)
        dueValue.text = dueDate?.format(DateTimeFormatter.ISO_LOCAL_DATE) ?: "Not scheduled"
        graceValue.text = if (dueDate != null) {
            "Grace Period Until: ${dueDate.plusDays(prefs.graceDays.toLong())}"
        } else {
            "Grace Period Until: Not scheduled"
        }
        syncedValue.text = "Last Synced: ${formatSyncTime(prefs.lastSyncedAt)}"
        val policiesActive = policy.areConsentedPoliciesApplied()
        policyBanner.text = if (policiesActive) {
            "Required device policies are active. Verify hardware security in Android Settings."
        } else {
            "Security setup needs attention. Device Owner mode and customer consent are required."
        }
        policyBanner.setTextColor(if (policiesActive) Color.rgb(110, 231, 183) else Color.rgb(245, 184, 68))
        policyBanner.background = rounded(
            if (policiesActive) Color.rgb(19, 57, 54) else Color.rgb(58, 47, 31),
            12,
        )
        bootloaderValue.text = "Verify in Android Settings"
        verifiedBootValue.text = "Not independently verified"
        oemUnlockValue.text = "Confirm it is disabled"
        requiredPoliciesValue.text = if (policiesActive) "Active" else "Not active"
        requiredPoliciesValue.setTextColor(
            if (policiesActive) Color.rgb(110, 231, 183) else Color.rgb(245, 184, 68),
        )
        ownerValue.text = if (policy.isDeviceOwner()) "Active (Device Owner)" else "Not Active"
        ownerValue.setTextColor(
            if (policy.isDeviceOwner()) Color.rgb(110, 231, 183) else Color.rgb(245, 184, 68),
        )
        val frpActive = policy.isFactoryResetProtectionActive(prefs.frpAccountIds)
        frpValue.text = when {
            frpActive && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R ->
                "Active (Enterprise FRP)"
            frpActive -> "Sign in Shop Gmail for FRP"
            else -> "Not active"
        }
        frpValue.setTextColor(
            if (frpActive && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                Color.rgb(110, 231, 183)
            } else {
                Color.rgb(245, 184, 68)
            },
        )
        val token = prefs.deviceToken
        tokenValue.text = token?.let {
            "Active • ${it.take(6)}…${it.takeLast(4)}"
        } ?: "Not registered"
        tokenValue.setTextColor(if (token == null) Color.rgb(245, 184, 68) else Color.rgb(190, 205, 231))
        endpointValue.text = prefs.serverBaseUrl.ifBlank { "Not configured" }
        val activeEnrolled = policy.isDeviceOwner() &&
            !prefs.deviceToken.isNullOrBlank() &&
            prefs.cachedStatus == "Active"
        configureButton.visibility = if (activeEnrolled) View.GONE else View.VISIBLE
        releaseButton.visibility = if (
            activeEnrolled
        ) View.VISIBLE else View.GONE
        val locationControlAvailable =
            policy.isDeviceOwner() &&
                !prefs.deviceToken.isNullOrBlank() &&
                prefs.cachedStatus != "Released"
        locationSharingCard.visibility =
            if (locationControlAvailable) View.VISIBLE else View.GONE
        locationSharingStatus.text = if (prefs.locationSharingEnabled) {
            if (prefs.locationSharingRequired) {
                "Required until all installments are paid. Location is shared during check-ins."
            } else {
                "Sharing is on. A fresh available location is included with each check-in."
            }
        } else {
            "Sharing is off. No phone location is sent."
        }
        locationSharingStatus.setTextColor(
            if (prefs.locationSharingEnabled) Color.rgb(110, 231, 183)
            else Color.rgb(166, 182, 211),
        )
        locationSharingButton.text =
            if (prefs.locationSharingRequired) "Required until paid off"
            else if (prefs.locationSharingEnabled) "Stop location sharing"
            else "Enable location sharing"
        locationSharingButton.isEnabled = !prefs.locationSharingRequired
        locationSharingButton.background = rounded(
            if (prefs.locationSharingEnabled) Color.rgb(84, 43, 55)
            else Color.rgb(38, 51, 74),
            16,
        )
    }

    private fun showLocationSharingDialog() {
        if (prefs.locationSharingRequired) {
            Toast.makeText(
                this,
                "Location sharing is required until all installments are paid.",
                Toast.LENGTH_LONG,
            ).show()
            return
        }
        if (!prefs.locationSharingEnabled) {
            AlertDialog.Builder(this)
                .setTitle("Enable location sharing?")
                .setMessage(
                    "If you agree, LockGuard will request the latest available GPS or network location during check-ins and send it to the shop admin. Background checks are scheduled about every 30 minutes; while the app is open, checks can happen about once a minute. Android may delay background checks. This is not continuous sensor streaming. The shop can see the latest saved coordinates and time in Devices. You can stop sharing here; the saved location is cleared when the phone next checks in, or when the device is released.",
                )
                .setNegativeButton("Cancel", null)
                .setPositiveButton("I agree, enable") { _, _ ->
                    if (!policy.isDeviceOwner() || prefs.deviceToken.isNullOrBlank()) {
                        Toast.makeText(this, "Enroll the device before enabling location sharing.", Toast.LENGTH_LONG).show()
                        return@setPositiveButton
                    }
                    if (!policy.grantLocationPermissions()) {
                        Toast.makeText(
                            this,
                            "Android could not grant location permission. Location sharing remains off.",
                            Toast.LENGTH_LONG,
                        ).show()
                        return@setPositiveButton
                    }
                    prefs.locationSharingEnabled = true
                    refreshDetails()
                    SyncScheduler.enqueueNow(this)
                    Toast.makeText(this, "Location sharing is on. You can stop it here at any time.", Toast.LENGTH_LONG).show()
                }
                .show()
        } else {
            AlertDialog.Builder(this)
                .setTitle("Stop location sharing?")
                .setMessage(
                    "The app will stop reading and sending location immediately. Android location permission will be revoked. The shop's saved coordinates will be cleared at the next successful check-in.",
                )
                .setNegativeButton("Keep sharing", null)
                .setPositiveButton("Stop sharing") { _, _ ->
                    policy.disableLocationReporting()
                    refreshDetails()
                    SyncScheduler.enqueueNow(this)
                    Toast.makeText(this, "Location sharing is off.", Toast.LENGTH_SHORT).show()
                }
                .show()
        }
    }

    private fun showConsentNotice() {
        val message = """
            LockGuard Agent is for this financed device only.

            If you accept and this device is enrolled as Device Owner, the app can:
            • check installment status with the shop server;
            • request phone-state permission to read the IMEI for device matching, or let you enter it manually if Android does not provide it;
            • display the due date and grace period;
            • share the latest available phone location during check-ins while installments remain unpaid;
            • restrict factory reset, safe boot, and USB debugging while the installment plan is active;
            • block uninstall until the shop releases the device;
            • show a full-screen payment-status notice after an overdue lock command.

            The app does not hide itself. An internet connection is needed for current payment status and server commands. The shop can issue a device-specific offline PIN that is valid for one 15-minute window and grants a temporary 30-minute local unlock; it does not mark a payment as received.

            You can contact the shop before accepting. After the full balance is paid, the shop's server can authorize a release that clears these restrictions and asks Android to remove Device Owner status. If the phone's manufacturer or Android version refuses that request, the shop may need to complete an authorized manual release.
        """.trimIndent()
        AlertDialog.Builder(this)
            .setTitle("Review device management")
            .setMessage(message)
            .setNegativeButton("Not now", null)
            .setPositiveButton("I agree and enable") { _, _ ->
                if (!policy.isDeviceOwner()) {
                    Toast.makeText(this, "Device Owner provisioning is required first.", Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                prefs.consentAccepted = true
                prefs.consentVersion = AgentPrefs.CONSENT_VERSION
                val applied = policy.applyConsentedPolicies()
                refreshDetails()
                Toast.makeText(
                    this,
                    if (applied) "Management enabled on this device." else "Android could not apply the management policies.",
                    Toast.LENGTH_LONG,
                ).show()
                SyncScheduler.enqueueNow(this)
                if (!prefs.enrollmentToken.isNullOrBlank()) {
                    provisioningEnrollmentFlowStarted = false
                    startProvisionedEnrollmentFlow()
                }
            }
            .show()
    }

    private fun startProvisionedEnrollmentFlow() {
        val enrollmentToken = prefs.enrollmentToken ?: return
        if (provisioningEnrollmentFlowStarted) return
        provisioningEnrollmentFlowStarted = true

        if (!policy.isDeviceOwner()) {
            showEnrollmentDialog(
                initialMessage = "This phone is not provisioned as Device Owner. The setup QR must complete Android device-owner setup before enrollment.",
            )
            return
        }
        if (!prefs.consentAccepted || prefs.consentVersion != AgentPrefs.CONSENT_VERSION) {
            provisioningEnrollmentFlowStarted = false
            showConsentNotice()
            return
        }
        if (!policy.areConsentedPoliciesApplied()) {
            showEnrollmentDialog(
                initialMessage = "Enrollment is waiting because the consented device policies could not be applied. Review device setup, then try again.",
            )
            return
        }
        if (checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            enrollmentPermissionRequested = true
            requestPermissions(
                arrayOf(Manifest.permission.READ_PHONE_STATE),
                REQUEST_IMEI_PERMISSION,
            )
            return
        }

        val imei = readDeviceImei()
        if (imei.isNullOrBlank()) {
            showEnrollmentDialog(
                initialMessage = "The phone did not provide an IMEI automatically. Enter the device IMEI below to finish enrollment.",
            )
        } else {
            showEnrollmentDialog(
                suggestedImei = imei,
                initialMessage = "Device details are ready. Secure enrollment is starting.",
                autoSubmit = true,
            )
        }
    }

    @Suppress("MissingPermission")
    private fun readDeviceImei(): String? {
        val telephony = getSystemService(TELEPHONY_SERVICE) as? TelephonyManager
            ?: return null
        val candidates = runCatching {
            buildList {
                add(telephony.imei)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    add(telephony.getImei(1))
                }
            }
        }.getOrDefault(emptyList())
        return candidates
            .filterNotNull()
            .map { it.replace("\\s".toRegex(), "") }
            .firstOrNull { it.matches(Regex("^[0-9]{8,32}$")) }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_IMEI_PERMISSION || !enrollmentPermissionRequested) return
        enrollmentPermissionRequested = false
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            provisioningEnrollmentFlowStarted = false
            startProvisionedEnrollmentFlow()
        } else {
            provisioningEnrollmentFlowStarted = true
            showEnrollmentDialog(
                initialMessage = "IMEI permission was not granted. Enter the phone's IMEI manually to continue; the enrollment token is already filled.",
            )
        }
    }

    private fun showConfigureServer() {
        val fields = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), 0)
        }
        val url = EditText(this).apply {
            hint = "https://www.srinstallment.com"
            setSingleLine(true)
            setText(prefs.serverBaseUrl)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val phone = EditText(this).apply {
            hint = "Shop phone (optional)"
            setSingleLine(true)
            setText(prefs.shopPhone)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val payment = EditText(this).apply {
            hint = "Shop payment details (optional)"
            minLines = 2
            setText(prefs.paymentInstructions)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        fields.addView(url)
        fields.addView(phone)
        fields.addView(payment)
        AlertDialog.Builder(this)
            .setTitle("Configure server and shop")
            .setMessage("Use the secure HTTPS server base URL. Payment details entered here are stored locally on this phone.")
            .setView(fields)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ ->
                val value = url.text.toString().trim().trimEnd('/')
                if (!value.startsWith("https://", ignoreCase = true)) {
                    Toast.makeText(this, "Enter a valid HTTPS URL.", Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                prefs.serverBaseUrl = value
                prefs.shopPhone = phone.text.toString()
                prefs.paymentInstructions = payment.text.toString()
                refreshDetails()
                Toast.makeText(this, "Settings saved.", Toast.LENGTH_SHORT).show()
            }
            .show()
    }

    private fun showEnrollmentDialog(
        suggestedImei: String = prefs.deviceImei,
        initialMessage: String = "",
        autoSubmit: Boolean = false,
    ) {
        val fields = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), 0)
        }
        val enrollment = EditText(this).apply {
            hint = "One-time enrollment token from admin"
            setSingleLine(true)
            setSelectAllOnFocus(true)
            setText(prefs.enrollmentToken.orEmpty())
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val pasteCurrentToken = Button(this).apply {
            text = "Paste current token from Admin"
            isAllCaps = false
        }
        val imei = EditText(this).apply {
            hint = "Phone IMEI"
            setSingleLine(true)
            inputType = android.text.InputType.TYPE_CLASS_PHONE
            setText(suggestedImei)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val model = EditText(this).apply {
            hint = "Device model (optional)"
            setSingleLine(true)
            setText(android.os.Build.MODEL)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        fields.addView(enrollment)
        fields.addView(pasteCurrentToken)
        fields.addView(imei)
        fields.addView(model)
        val feedback = text(
            initialMessage,
            13f,
            if (initialMessage.isBlank()) Color.rgb(245, 184, 68) else Color.rgb(245, 184, 68),
        ).apply {
            setPadding(0, dp(12), 0, dp(4))
            visibility = if (initialMessage.isBlank()) View.GONE else View.VISIBLE
        }
        fields.addView(feedback)
        val dialog = AlertDialog.Builder(this)
            .setTitle("Enroll this device")
            .setMessage("The token shown here is saved on this phone. Regenerating it in Admin does not update the phone automatically. Copy the current Device Token in the Setup QR modal, then tap “Paste current token from Admin” before retrying.")
            .setView(fields)
            .setNegativeButton("Cancel", null)
            .setPositiveButton(if (autoSubmit) "Enrolling…" else "Enroll", null)
            .create()
        var submitting = false
        var completed = false
        dialog.setOnShowListener {
            val enrollButton = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            fun setFeedback(message: String, success: Boolean = false) {
                feedback.text = message
                feedback.visibility = View.VISIBLE
                feedback.setTextColor(
                    if (success) Color.rgb(110, 231, 183) else Color.rgb(255, 153, 153),
                )
            }
            pasteCurrentToken.setOnClickListener {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as? ClipboardManager
                val copiedToken = clipboard?.primaryClip
                    ?.takeIf { it.itemCount > 0 }
                    ?.getItemAt(0)
                    ?.coerceToText(this)
                    ?.toString()
                    ?.trim()
                if (copiedToken.isNullOrBlank()) {
                    setFeedback("Copy the current Device Token from Admin first.")
                } else if (copiedToken.length !in 16..256) {
                    setFeedback("The clipboard text does not look like a valid setup token. Copy the Device Token, not the JSON.")
                } else {
                    enrollment.setText(copiedToken)
                    enrollment.setSelection(enrollment.text.length)
                    setFeedback("The current Admin token replaced the saved value. You can retry enrollment.", success = true)
                }
            }
            fun submitEnrollment() {
                if (completed) {
                    dialog.dismiss()
                    return
                }
                if (submitting) return
                val enrollmentToken = enrollment.text.toString().trim()
                val imeiValue = imei.text.toString().replace("\\s".toRegex(), "").trim()
                if (enrollmentToken.isBlank() || imeiValue.length < 8) {
                    enrollButton.text = "Enroll"
                    setFeedback("Enter the setup token and a valid phone IMEI.")
                    return
                }
                if (!policy.isDeviceOwner() || !prefs.consentAccepted) {
                    enrollButton.text = "Enroll"
                    setFeedback("Device Owner setup and customer consent are required before enrollment.")
                    return
                }
                if (!policy.areConsentedPoliciesApplied()) {
                    enrollButton.text = "Enroll"
                    setFeedback("Required consented device policies are not active. Review the setup and try again.")
                    return
                }
                val modelValue = model.text.toString()
                submitting = true
                enrollButton.isEnabled = false
                setFeedback("Contacting the enrollment server…", success = true)
                Thread {
                    val result = runCatching {
                        AgentApiClient(this).enroll(enrollmentToken, imeiValue, modelValue)
                    }
                    runOnUiThread {
                        submitting = false
                        enrollButton.isEnabled = true
                        result.fold(
                            onSuccess = { response ->
                                val token = response.optString("deviceToken")
                                val returnedEndpoint = response.optString("serverEndpoint")
                                if (token.isBlank()) {
                                    setFeedback("The server did not return a device credential. Check the server response and try again.")
                                    return@fold
                                }
                                prefs.deviceToken = token
                                prefs.enrollmentToken = null
                                prefs.acceptServerExtras(response)
                                prefs.acceptEnforcementSchedule(response)
                                prefs.cachedStatus = "Active"
                                val frpApplied = runCatching {
                                    policy.applyConsentedPolicies()
                                }.getOrDefault(false)
                                prefs.deviceImei = imeiValue
                                returnedEndpoint.substringBeforeLast("/api/agent/check-in")
                                    .takeIf { it.startsWith("https://") }
                                    ?.let { prefs.serverBaseUrl = it }
                                SyncScheduler.schedule(this)
                                SyncScheduler.enqueueNow(this)
                                refreshDetails()
                                completed = true
                                enrollButton.text = "Done"
                                setFeedback(
                                    if (frpApplied) {
                                        "Enrollment successful. The device credential and Enterprise FRP settings were saved securely."
                                    } else {
                                        "Enrollment succeeded, but device policies could not be fully applied. Check the FRP account IDs and try Check In again."
                                    },
                                    success = frpApplied,
                                )
                            },
                            onFailure = { error ->
                                enrollButton.text = "Retry"
                                setFeedback("Enrollment failed: ${error.message ?: "The server could not complete enrollment."}")
                            }
                        )
                    }
                }.start()
            }
            enrollButton.setOnClickListener { submitEnrollment() }
            if (autoSubmit) {
                dialog.window?.decorView?.postDelayed({ submitEnrollment() }, 250)
            }
        }
        dialog.show()
    }

    private fun doCheckIn() {
        if (prefs.pendingOfflineRelease) {
            SyncScheduler.enqueueOfflineReleaseReport(this)
            Toast.makeText(
                this,
                "This device has been released locally. Keep the app installed until the server confirms it.",
                Toast.LENGTH_LONG,
            ).show()
            return
        }
        if (prefs.deviceToken == null) {
            showEnrollmentDialog()
            return
        }
        Thread {
            val result = runCatching {
                val response = AgentApiClient(this).checkIn()
                val commands = response.optJSONArray("pendingCommands")
                val releaseCommand = (0 until (commands?.length() ?: 0))
                    .mapNotNull { index -> commands?.optJSONObject(index) }
                    .firstOrNull { command -> command.optString("action") == "release" }
                val releaseResult = releaseCommand
                    ?.optString("id")
                    ?.takeIf(String::isNotBlank)
                    ?.let { commandId -> AgentReleaseProcessor(this).complete(commandId) }
                response to releaseResult
            }
            runOnUiThread {
                result.onSuccess { (response, releaseResult) ->
                    if (releaseResult == AgentReleaseResult.CONFIRMED) {
                        refreshDetails()
                        Toast.makeText(
                            this,
                            "Release confirmed. You can now uninstall LockGuard and reset the phone.",
                            Toast.LENGTH_LONG,
                        ).show()
                        return@onSuccess
                    }
                    if (releaseResult == AgentReleaseResult.ACKNOWLEDGMENT_PENDING) {
                        refreshDetails()
                        SyncScheduler.enqueueNow(this)
                        Toast.makeText(
                            this,
                            "The phone was released locally. Keep LockGuard installed while server confirmation retries.",
                            Toast.LENGTH_LONG,
                        ).show()
                        return@onSuccess
                    }
                    val frpAccountIdsChanged = prefs.acceptServerExtras(response)
                    prefs.acceptEnforcementSchedule(response)
                    val device = response.optJSONObject("device")
                    if (device != null) {
                        prefs.cachedStatus = device.optString("status", prefs.cachedStatus)
                        prefs.nextDueDate = device.optString("nextDueDate", "").take(10)
                        prefs.graceDays = device.optInt("graceDays", prefs.graceDays)
                        prefs.lockMessage = device.optString("lockMessage", prefs.lockMessage)
                        prefs.lastSyncedAt = response.optString("serverTime", Instant.now().toString())
                        if (
                            device.has("locationSharingEnabled") &&
                            !device.optBoolean("locationSharingEnabled", false) &&
                            prefs.locationSharingEnabled
                        ) {
                            policy.disableLocationReporting()
                        }
                    }
                    if (policy.isDeviceOwner()) {
                        policy.applyConsentedPolicies(
                            refreshFrpPolicy = frpAccountIdsChanged || prefs.frpAccountIds.isNotEmpty(),
                        )
                    }
                    refreshDetails()
                    SyncScheduler.enqueueNow(this)
                    Toast.makeText(
                        this,
                        if (releaseResult == AgentReleaseResult.FAILED) {
                            "Android could not release Device Owner. Keep LockGuard installed and contact the shop."
                        } else {
                            "Device status synchronized."
                        },
                        if (releaseResult == AgentReleaseResult.FAILED) Toast.LENGTH_LONG else Toast.LENGTH_SHORT,
                    ).show()
                    if (prefs.cachedStatus == "Locked") openLockScreen()
                }.onFailure {
                    Toast.makeText(this, it.message ?: "Could not reach the server.", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
    }

    private fun showReleaseDialog() {
        OfflineReleaseDialog.show(this, prefs, policy) {
            LockNotifications.dismiss(this)
            SyncScheduler.enqueueOfflineReleaseReport(this)
            refreshDetails()
            Toast.makeText(
                this,
                "Device released locally. Server confirmation will retry when it reconnects.",
                Toast.LENGTH_LONG,
            ).show()
        }
    }

    private fun openLockScreen() {
        startActivity(Intent(this, LockScreenActivity::class.java))
    }

    private fun addDiagnosticRow(container: LinearLayout, label: String): TextView {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(5), 0, dp(5))
        }
        row.addView(
            text(label, 12f, Color.rgb(151, 169, 199)),
            LinearLayout.LayoutParams(dp(128), ViewGroup.LayoutParams.WRAP_CONTENT),
        )
        val value = text("—", 12f, Color.rgb(219, 229, 246)).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }
        row.addView(value, weightParams())
        container.addView(row)
        return value
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(18), dp(18), dp(18), dp(18))
        background = rounded(Color.rgb(19, 31, 61), 22).apply {
            setStroke(dp(1), Color.rgb(30, 41, 59))
        }
        elevation = dp(3).toFloat()
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { bottomMargin = dp(14); topMargin = dp(8) }
    }

    private fun button(label: String, color: Int, action: () -> Unit): Button =
        Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 15f
            setTextColor(Color.WHITE)
            background = rounded(color, 16)
            setOnClickListener { action() }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(54),
            ).apply { bottomMargin = dp(10) }
        }

    private fun badge(value: String): TextView = text(value.uppercase(), 12f, Color.WHITE, true).apply {
        gravity = Gravity.CENTER
        setPadding(dp(12), dp(8), dp(12), dp(8))
        background = rounded(statusColor(value), 18)
    }

    private fun text(value: String, size: Float, color: Int, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(2), 0, dp(2))
        }

    private fun spacer(height: Int) = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(height))
    }

    private fun rounded(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    }

    private fun weightParams() = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun statusColor(status: String): Int = when {
        status.contains("lock", true) -> Color.rgb(220, 38, 38)
        status.contains("grace", true) -> Color.rgb(217, 119, 6)
        status.contains("release", true) -> Color.rgb(5, 150, 105)
        status.contains("active", true) -> Color.rgb(5, 150, 105)
        else -> Color.rgb(13, 148, 136)
    }

    private fun parseDate(value: String): LocalDate? =
        runCatching { LocalDate.parse(value.take(10)) }.getOrNull()

    private fun formatSyncTime(value: String): String {
        if (value.isBlank()) return "Not yet"
        return runCatching {
            Instant.parse(value).atZone(java.time.ZoneId.systemDefault())
                .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
        }.getOrDefault(value)
    }

    private companion object {
        const val REQUEST_IMEI_PERMISSION = 8002
        const val FOREGROUND_SYNC_INTERVAL_MS = 60_000L
    }
}
