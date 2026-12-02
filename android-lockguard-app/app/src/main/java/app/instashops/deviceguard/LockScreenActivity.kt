package app.instashops.deviceguard

import android.app.Activity
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.time.LocalDate
import java.time.format.DateTimeFormatter

class LockScreenActivity : Activity() {
    private lateinit var prefs: AgentPrefs
    private lateinit var policy: DevicePolicyController
    private val syncPollHandler = Handler(Looper.getMainLooper())
    private val syncPoll = object : Runnable {
        override fun run() {
            SyncScheduler.enqueueNow(this@LockScreenActivity)
            syncPollHandler.postDelayed(this, FOREGROUND_SYNC_INTERVAL_MS)
        }
    }
    private val unlockReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            runCatching { stopLockTask() }
            finish()
        }
    }
    private var receiverRegistered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = AgentPrefs(this)
        policy = DevicePolicyController(this)
        window.addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
        )
        render()
    }

    override fun onResume() {
        super.onResume()
        if (prefs.isOfflineUnlockActive()) {
            runCatching { stopLockTask() }
            finish()
            return
        }
        if (prefs.cachedStatus == "Active" || prefs.cachedStatus == "Released") {
            runCatching { stopLockTask() }
            finish()
            return
        }
        val status = prefs.cachedStatus
        if (
            status != "Locked" &&
            status != "Lock Queued" &&
            status != "Unlock Queued" &&
            status != "Release Queued"
        ) {
            finish()
            return
        }
        if (!receiverRegistered) {
            val filter = IntentFilter(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
            if (android.os.Build.VERSION.SDK_INT >= 33) {
                registerReceiver(unlockReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(unlockReceiver, filter)
            }
            receiverRegistered = true
        }
        if (policy.isDeviceOwner() && prefs.consentAccepted) {
            policy.enterKioskIfManaged()
            runCatching { startLockTask() }
        }
        SyncScheduler.enqueueNow(this)
        syncPollHandler.removeCallbacks(syncPoll)
        syncPollHandler.postDelayed(syncPoll, FOREGROUND_SYNC_INTERVAL_MS)
    }

    override fun onPause() {
        syncPollHandler.removeCallbacks(syncPoll)
        super.onPause()
    }

    override fun onDestroy() {
        syncPollHandler.removeCallbacks(syncPoll)
        if (receiverRegistered) {
            runCatching { unregisterReceiver(unlockReceiver) }
            receiverRegistered = false
        }
        super.onDestroy()
    }

    private fun render() {
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.rgb(45, 13, 27)) }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(22), dp(30), dp(22), dp(30))
        }
        scroll.addView(root)
        setContentView(scroll)

        root.addView(text("LOCKGUARD AGENT", 13f, Color.rgb(255, 190, 200), true))
        val title = if (prefs.lockMessage.startsWith("Device offline too long")) {
            "Device offline too long"
        } else {
            "Payment status needs attention"
        }
        root.addView(text(title, 25f, Color.WHITE, true).apply {
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, dp(8))
        })
        val status = card()
        status.addView(text("DEVICE STATUS", 12f, Color.rgb(255, 183, 193), true))
        status.addView(text(prefs.cachedStatus.uppercase(), 21f, Color.rgb(255, 96, 122), true))
        val due = runCatching { LocalDate.parse(prefs.nextDueDate) }.getOrNull()
        status.addView(text(
            "Next due: ${due?.format(DateTimeFormatter.ISO_LOCAL_DATE) ?: "Not scheduled"}",
            16f,
            Color.WHITE,
            true,
        ))
        if (due != null) {
            status.addView(text(
                "Grace period ended: ${due.plusDays(prefs.graceDays.toLong())}",
                14f,
                Color.rgb(255, 197, 97),
            ))
        }
        val reason = prefs.lockMessage.ifBlank {
            "The agreed grace period may have ended. If you have paid, contact the shop and check the latest status."
        }
        status.addView(text(reason, 14f, Color.rgb(233, 218, 224)).apply {
            setPadding(0, dp(12), 0, 0)
        })
        root.addView(status)

        val payment = card()
        payment.addView(text(
            if (prefs.shopName.isBlank()) "SHOP PAYMENT DETAILS" else prefs.shopName.uppercase(),
            12f,
            Color.rgb(255, 197, 97),
            true,
        ))
        val paymentLines = buildList {
            if (prefs.easypaisaNumber.isNotBlank()) {
                add("Easypaisa${prefs.easypaisaAccountName.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""}: ${prefs.easypaisaNumber}")
            }
            if (prefs.jazzcashNumber.isNotBlank()) {
                add("JazzCash${prefs.jazzcashAccountName.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""}: ${prefs.jazzcashNumber}")
            }
            if (prefs.bankDetails.isNotBlank()) add("Bank: ${prefs.bankDetails}")
            if (prefs.paymentInstructions.isNotBlank()) add(prefs.paymentInstructions)
        }
        payment.addView(text(
            paymentLines.joinToString("\n\n").ifBlank {
                "Payment instructions have not been configured. Call the shop to confirm the correct payment account."
            },
            14f,
            Color.WHITE,
        ))
        payment.addView(text("SHOP CONTACT", 12f, Color.rgb(255, 197, 97), true).apply {
            setPadding(0, dp(14), 0, dp(3))
        })
        payment.addView(text(
            if (prefs.shopPhone.isNotBlank()) {
                "Phone / WhatsApp: ${prefs.shopPhone}\n\nIf calls are unavailable on this locked phone, contact the shop on WhatsApp from another device."
            } else {
                "No contact number is configured. Ask the shop to add a Support phone in Admin Settings > Shop payment details, then check in again."
            },
            15f,
            Color.WHITE,
        ))
        root.addView(payment)

        if (prefs.locationSharingEnabled) {
            val locationCard = card()
            locationCard.addView(text(
                if (prefs.locationSharingRequired) "LOCATION REQUIRED UNTIL PAID OFF"
                else "LOCATION SHARING",
                12f,
                Color.rgb(255, 197, 97),
                true,
            ))
            locationCard.addView(text(
                if (prefs.locationSharingRequired) {
                    "Location sharing cannot be turned off while installments remain unpaid. It stops after payoff and device release."
                } else {
                    "Location sharing is on. Check-ins may send updates while locked. You can stop future reports here without changing payment or lock status."
                },
                13f,
                Color.rgb(233, 218, 224),
            ))
            if (!prefs.locationSharingRequired) locationCard.addView(actionButton("Stop location sharing", Color.rgb(103, 46, 61)) {
                AlertDialog.Builder(this)
                    .setTitle("Stop location sharing?")
                    .setMessage("The app will stop reading and sending location immediately. The saved point is cleared at the next successful check-in.")
                    .setNegativeButton("Keep sharing", null)
                    .setPositiveButton("Stop sharing") { _, _ ->
                        policy.disableLocationReporting()
                        SyncScheduler.enqueueNow(this)
                        Toast.makeText(this, "Location sharing is off.", Toast.LENGTH_SHORT).show()
                        render()
                    }
                    .show()
            })
            root.addView(locationCard)
        }

        val pinCard = card()
        pinCard.addView(text("OFFLINE MASTER UNLOCK PIN", 12f, Color.rgb(255, 197, 97), true))
        pinCard.addView(text(
            "Ask the shop administrator for a current device-specific PIN. It is valid for one 15-minute window, works once, and temporarily unlocks this phone for 30 minutes. This phone must have checked in since offline PIN support was enabled.",
            13f,
            Color.rgb(233, 218, 224),
        ))
        val pin = EditText(this).apply {
            hint = "6-digit PIN"
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or
                android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(android.text.InputFilter.LengthFilter(6))
            setTextColor(Color.WHITE)
            setHintTextColor(Color.LTGRAY)
            background = rounded(Color.rgb(75, 31, 46), 12)
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }
        pinCard.addView(pin, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(52),
        ).apply { topMargin = dp(12) })
        pinCard.addView(actionButton("Enter Offline Unlock PIN", Color.rgb(103, 46, 61)) {
            verifyOfflinePin(pin.text.toString())
        })
        root.addView(pinCard)

        if (policy.isDeviceOwner() && !prefs.offlineReleasePasswordHash.isNullOrBlank()) {
            root.addView(actionButton("Permanent release (shop password)", Color.rgb(150, 32, 55)) {
                OfflineReleaseDialog.show(this, prefs, policy) {
                    LockNotifications.dismiss(this)
                    runCatching { stopLockTask() }
                    SyncScheduler.enqueueOfflineReleaseReport(this)
                    Toast.makeText(
                        this,
                        "Device released locally. Keep the app installed until server confirmation.",
                        Toast.LENGTH_LONG,
                    ).show()
                    finish()
                }
            })
        }

        root.addView(actionButton("I Have Paid / Check Status", Color.rgb(48, 105, 245)) {
            checkStatus()
        })
        root.addView(actionButton("Return to LockGuard details", Color.rgb(45, 59, 79)) {
            finish()
        })
        root.addView(text(
            "Only use the payment details confirmed by the shop. A successful payment may take time to appear in the system.",
            11f,
            Color.rgb(197, 174, 184),
        ).apply { gravity = Gravity.CENTER; setPadding(dp(8), dp(12), dp(8), 0) })
    }

    private fun checkStatus() {
        if (prefs.deviceToken == null) {
            Toast.makeText(this, "This phone is not enrolled with the server.", Toast.LENGTH_LONG).show()
            return
        }
        Thread {
            val result = runCatching { AgentApiClient(this).checkIn() }
            runOnUiThread {
                result.onSuccess { response ->
                    val frpAccountIdsChanged = prefs.acceptServerExtras(response)
                    prefs.acceptEnforcementSchedule(response)
                    val device = response.optJSONObject("device")
                    if (device != null) {
                        prefs.cachedStatus = device.optString("status", prefs.cachedStatus)
                        prefs.nextDueDate = device.optString("nextDueDate", prefs.nextDueDate).take(10)
                        prefs.graceDays = device.optInt("graceDays", prefs.graceDays)
                        prefs.lockMessage = device.optString("lockMessage", prefs.lockMessage)
                        if (
                            device.has("locationSharingEnabled") &&
                            !device.optBoolean("locationSharingEnabled", false) &&
                            prefs.locationSharingEnabled
                        ) {
                            DevicePolicyController(this).disableLocationReporting()
                        }
                    }
                    if (DevicePolicyController(this).isDeviceOwner()) {
                        DevicePolicyController(this).applyConsentedPolicies(
                            refreshFrpPolicy = frpAccountIdsChanged || prefs.frpAccountIds.isNotEmpty(),
                        )
                    }
                    val status = prefs.cachedStatus
                    if (status == "Active" || status == "Released") {
                        prefs.cachedStatus = status
                        LockNotifications.dismiss(this)
                        runCatching { stopLockTask() }
                        Toast.makeText(this, "Server confirms $status.", Toast.LENGTH_LONG).show()
                        finish()
                    } else {
                        SyncScheduler.enqueueNow(this)
                        Toast.makeText(this, "Server status: $status. Contact the shop if this is unexpected.", Toast.LENGTH_LONG).show()
                        render()
                    }
                }.onFailure {
                    Toast.makeText(this, "Could not reach the server. Please call the shop.", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
    }

    private fun verifyOfflinePin(entered: String) {
        if (!prefs.mayTryOfflinePin()) {
            val remaining = ((prefs.offlinePinBlockedUntil - prefs.trustedNowEpochMillis()) / 1000).coerceAtLeast(1)
            Toast.makeText(this, "Too many attempts. Try again in about $remaining seconds.", Toast.LENGTH_LONG).show()
            return
        }
        val now = prefs.trustedNowEpochMillis()
        val slot = OfflinePinVerifier.matchingCurrentSlot(
            enteredPin = entered,
            encodedSeed = prefs.offlinePinSeed,
            imei = prefs.deviceImei,
            epochMillis = now,
        )
        if (slot == null) {
            val failures = prefs.recordOfflinePinFailure()
            Toast.makeText(
                this,
                if (failures >= 5) "Too many attempts. PIN entry is paused for five minutes."
                else "PIN is invalid or expired. ${5 - failures} attempts remain.",
                Toast.LENGTH_LONG,
            ).show()
            return
        }
        if (!prefs.acceptOfflinePinSlot(slot)) {
            Toast.makeText(this, "This PIN window has already been used or expired.", Toast.LENGTH_LONG).show()
            return
        }
        SyncScheduler.enqueueOfflineUnlockExpiry(this)
        LockNotifications.dismiss(this)
        runCatching { stopLockTask() }
        Toast.makeText(this, "Temporary offline access is enabled for 30 minutes. Payment status is unchanged.", Toast.LENGTH_LONG).show()
        finish()
    }

    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(18), dp(18), dp(18), dp(18))
        background = rounded(Color.rgb(70, 26, 42), 20)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { bottomMargin = dp(14); topMargin = dp(9) }
    }

    private fun actionButton(label: String, color: Int, action: () -> Unit) =
        Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 14f
            setTextColor(Color.WHITE)
            background = rounded(color, 14)
            setOnClickListener { action() }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(52),
            ).apply { topMargin = dp(12) }
        }

    private fun text(value: String, size: Float, color: Int, bold: Boolean = false) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(3), 0, dp(3))
        }

    private fun rounded(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private companion object {
        const val FOREGROUND_SYNC_INTERVAL_MS = 60_000L
    }
}
