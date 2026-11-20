package com.vertex.lockguard

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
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
    private lateinit var diagnosticsValue: TextView
    private lateinit var endpointValue: TextView
    private lateinit var content: LinearLayout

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
        if (prefs.serverBaseUrl == BuildConfig.DEFAULT_SERVER_URL) {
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
        refreshDetails()
        if (prefs.cachedStatus == "Locked" && !prefs.isOfflineUnlockActive()) {
            openLockScreen()
        }
    }

    private fun buildScreen() {
        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.rgb(7, 18, 37))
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
        val icon = text("▣", 30f, Color.rgb(104, 99, 255), true)
        brandRow.addView(icon, LinearLayout.LayoutParams(dp(48), dp(48)))
        val titles = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titles.addView(text("LockGuard Agent", 21f, Color.WHITE, true))
        titles.addView(text("Device Owner Security & Compliance", 12f, Color.rgb(158, 174, 202)))
        brandRow.addView(titles)
        content.addView(brandRow)

        val consent = card()
        consent.addView(text("CUSTOMER DEVICE MANAGEMENT", 12f, Color.rgb(255, 190, 88), true))
        consent.addView(spacer(8))
        consent.addView(text(
            "This app can apply a payment-status lock only after this device is provisioned as Device Owner and the customer accepts the management notice.",
            14f,
            Color.rgb(213, 224, 243),
        ))
        consent.addView(spacer(12))
        val consentButton = button(
            if (prefs.consentAccepted) "Management notice accepted" else "Review & accept management notice",
            Color.rgb(42, 80, 142),
        ) { showConsentNotice() }
        consent.addView(consentButton)
        content.addView(consent)

        val statusCard = card()
        val statusHeader = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        statusHeader.addView(text("DEVICE STATUS", 12f, Color.rgb(170, 188, 215), true), weightParams())
        statusValue = badge(prefs.cachedStatus)
        statusHeader.addView(statusValue)
        statusCard.addView(statusHeader)
        statusCard.addView(spacer(18))
        statusCard.addView(text("Next Installment Due", 13f, Color.rgb(189, 202, 224)))
        dueValue = text("—", 24f, Color.WHITE, true)
        statusCard.addView(dueValue)
        graceValue = text("Grace Period Until: —", 14f, Color.rgb(255, 191, 79), true)
        statusCard.addView(graceValue)
        statusCard.addView(spacer(9))
        syncedValue = text("Last Synced: Not yet", 12f, Color.rgb(170, 188, 215))
        statusCard.addView(syncedValue)
        content.addView(statusCard)

        val diagnostics = card()
        diagnostics.addView(text("SECURITY DIAGNOSTICS", 12f, Color.rgb(170, 188, 215), true))
        diagnostics.addView(spacer(10))
        diagnosticsValue = text("", 13f, Color.rgb(222, 232, 248))
        diagnostics.addView(diagnosticsValue)
        diagnostics.addView(spacer(8))
        endpointValue = text("", 12f, Color.rgb(142, 163, 197))
        diagnostics.addView(endpointValue)
        content.addView(diagnostics)

        content.addView(button("Check In With Server Now", Color.rgb(47, 105, 245)) {
            doCheckIn()
        })
        content.addView(button("Configure Server URL", Color.rgb(32, 48, 73)) {
            showConfigureServer()
        })
        content.addView(button("Device enrollment / transfer", Color.rgb(25, 38, 60)) {
            showEnrollmentDialog()
        })

        val warning = card()
        warning.addView(text("SECURITY REQUIREMENTS", 12f, Color.rgb(255, 190, 88), true))
        warning.addView(spacer(7))
        warning.addView(text(
            "OEM unlocking should be off. Device Owner enrollment must be active. USB debugging should be off after provisioning. Android Device Owner mode is required; a normal APK install cannot control lock settings.",
            13f,
            Color.rgb(216, 225, 240),
        ))
        content.addView(warning)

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
        val owner = if (policy.isDeviceOwner()) "Active (Device Owner)" else "Not active"
        val consent = if (
            prefs.consentAccepted &&
            prefs.consentVersion == AgentPrefs.CONSENT_VERSION
        ) "Accepted (${prefs.consentVersion})" else "Not accepted"
        val token = if (prefs.deviceToken != null) "Registered" else "Not enrolled"
        val restrictions = if (policy.areConsentedPoliciesApplied()) {
            "Factory reset: blocked\nSafe boot: blocked\nUSB debugging: blocked\nApp uninstall: blocked"
        } else if (policy.isDeviceOwner() && prefs.consentAccepted) {
            "Management policies: incomplete; reapply before enrollment"
        } else {
            "Management restrictions: inactive"
        }
        diagnosticsValue.text =
            "Device Owner Mode: $owner\nCustomer consent: $consent\nDevice Token: $token\n$restrictions\nOEM unlocking: verify it is disabled in Android settings"
        endpointValue.text = "Server Endpoint: ${prefs.serverBaseUrl}/api/agent/check-in"
    }

    private fun showConsentNotice() {
        val message = """
            LockGuard Agent is for this financed device only.

            If you accept and this device is enrolled as Device Owner, the app can:
            • check installment status with the shop server;
            • display the due date and grace period;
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
            }
            .show()
    }

    private fun showConfigureServer() {
        val fields = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), 0)
        }
        val url = EditText(this).apply {
            hint = "https://your-server.example"
            setSingleLine(true)
            setText(prefs.serverBaseUrl.takeUnless { it == BuildConfig.DEFAULT_SERVER_URL }.orEmpty())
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

    private fun showEnrollmentDialog() {
        if (!policy.isDeviceOwner() || !prefs.consentAccepted) {
            Toast.makeText(
                this,
                "Provision as Device Owner and accept the management notice before enrollment.",
                Toast.LENGTH_LONG,
            ).show()
            return
        }
        if (!policy.areConsentedPoliciesApplied()) {
            Toast.makeText(
                this,
                "Required management policies are not active. Review the consent notice to retry before enrollment.",
                Toast.LENGTH_LONG,
            ).show()
            return
        }
        val fields = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), 0)
        }
        val enrollment = EditText(this).apply {
            hint = "One-time enrollment token from admin"
            setSingleLine(true)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val imei = EditText(this).apply {
            hint = "IMEI assigned by the shop"
            setSingleLine(true)
            inputType = android.text.InputType.TYPE_CLASS_PHONE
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
        fields.addView(imei)
        fields.addView(model)
        AlertDialog.Builder(this)
            .setTitle("Enroll this device")
            .setMessage("Enrollment sends the one-time token and IMEI to the HTTPS server. Use the enrollment token only for the assigned phone.")
            .setView(fields)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Enroll") { _, _ ->
                val enrollmentToken = enrollment.text.toString().trim()
                val imeiValue = imei.text.toString().trim()
                if (enrollmentToken.isBlank() || imeiValue.length < 8) {
                    Toast.makeText(this, "Enter the enrollment token and valid assigned IMEI.", Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                val modelValue = model.text.toString()
                Thread {
                    val result = runCatching {
                        AgentApiClient(this).enroll(enrollmentToken, imeiValue, modelValue)
                    }
                    runOnUiThread {
                        result.onSuccess { response ->
                            val token = response.optString("deviceToken")
                            val returnedEndpoint = response.optString("serverEndpoint")
                            if (token.isBlank()) {
                                Toast.makeText(this, "Server returned no device credential.", Toast.LENGTH_LONG).show()
                                return@onSuccess
                            }
                            prefs.deviceToken = token
                            prefs.offlinePinSeed = response.optString("offlinePinSeed")
                                .takeIf { it.isNotBlank() && it != "null" }
                            prefs.deviceImei = imeiValue.replace("\\s".toRegex(), "")
                            returnedEndpoint.substringBeforeLast("/api/agent/check-in")
                                .takeIf { it.startsWith("https://") }
                                ?.let { prefs.serverBaseUrl = it }
                            SyncScheduler.schedule(this)
                            SyncScheduler.enqueueNow(this)
                            refreshDetails()
                            Toast.makeText(this, "Device enrolled. Check-in is starting.", Toast.LENGTH_LONG).show()
                        }.onFailure {
                            Toast.makeText(this, it.message ?: "Enrollment failed.", Toast.LENGTH_LONG).show()
                        }
                    }
                }.start()
            }
            .show()
    }

    private fun doCheckIn() {
        if (prefs.deviceToken == null) {
            showEnrollmentDialog()
            return
        }
        Thread {
            val result = runCatching { AgentApiClient(this).checkIn() }
            runOnUiThread {
                result.onSuccess { response ->
                    prefs.acceptServerExtras(response)
                    val device = response.optJSONObject("device")
                    if (device != null) {
                        prefs.cachedStatus = device.optString("status", prefs.cachedStatus)
                        prefs.nextDueDate = device.optString("nextDueDate", "").take(10)
                        prefs.graceDays = device.optInt("graceDays", prefs.graceDays)
                        prefs.lockMessage = device.optString("lockMessage", prefs.lockMessage)
                        prefs.lastSyncedAt = response.optString("serverTime", Instant.now().toString())
                    }
                    refreshDetails()
                    SyncScheduler.enqueueNow(this)
                    Toast.makeText(this, "Device status synchronized.", Toast.LENGTH_SHORT).show()
                    if (prefs.cachedStatus == "Locked") openLockScreen()
                }.onFailure {
                    Toast.makeText(this, it.message ?: "Could not reach the server.", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
    }

    private fun openLockScreen() {
        startActivity(Intent(this, LockScreenActivity::class.java))
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(18), dp(18), dp(18), dp(18))
        background = rounded(Color.rgb(16, 34, 63), 22)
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
        status.contains("lock", true) -> Color.rgb(198, 45, 72)
        status.contains("grace", true) -> Color.rgb(165, 105, 31)
        status.contains("release", true) -> Color.rgb(65, 127, 99)
        status.contains("active", true) -> Color.rgb(39, 93, 174)
        else -> Color.rgb(26, 145, 133)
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
}
