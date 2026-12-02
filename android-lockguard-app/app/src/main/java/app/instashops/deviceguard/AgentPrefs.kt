package app.instashops.deviceguard

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.os.SystemClock
import org.json.JSONObject
import org.json.JSONArray
import java.time.Instant
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Small Keystore-backed store for the bearer token. The token is never written
 * as plaintext to SharedPreferences. Do not log token values or API responses
 * that may contain credentials.
 */
class AgentPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("lockguard_settings", Context.MODE_PRIVATE)
    private val securePrefs = context.getSharedPreferences("lockguard_secure", Context.MODE_PRIVATE)
    private val keyAlias = "lockguard_agent_token_key"

    init {
        if (!prefs.getBoolean(KEY_LOCATION_CONSENT_MIGRATION_V2, false)) {
            prefs.edit()
                .putBoolean(KEY_LOCATION_SHARING_ENABLED, false)
                .putString(KEY_LOCATION_CONSENT_VERSION, "")
                .putBoolean(KEY_LOCATION_CONSENT_MIGRATION_V2, true)
                .apply()
        }
    }

    var serverBaseUrl: String
        get() = normalizeBaseUrl(
            prefs.getString(KEY_SERVER_URL, BuildConfig.DEFAULT_SERVER_URL).orEmpty(),
        )
        set(value) { prefs.edit().putString(KEY_SERVER_URL, normalizeBaseUrl(value)).apply() }

    val hasConfiguredServer: Boolean
        get() = prefs.contains(KEY_SERVER_URL)

    var shopPhone: String
        get() = prefs.getString(KEY_SHOP_PHONE, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_SHOP_PHONE, value.trim()).apply() }

    var paymentInstructions: String
        get() = prefs.getString(KEY_PAYMENT_INFO, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_PAYMENT_INFO, value.trim()).apply() }

    var shopName: String
        get() = prefs.getString(KEY_SHOP_NAME, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_SHOP_NAME, value.trim()).apply() }

    var easypaisaAccountName: String
        get() = prefs.getString(KEY_EASYPAISA_NAME, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_EASYPAISA_NAME, value.trim()).apply() }

    var easypaisaNumber: String
        get() = prefs.getString(KEY_EASYPAISA_NUMBER, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_EASYPAISA_NUMBER, value.trim()).apply() }

    var jazzcashAccountName: String
        get() = prefs.getString(KEY_JAZZCASH_NAME, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_JAZZCASH_NAME, value.trim()).apply() }

    var jazzcashNumber: String
        get() = prefs.getString(KEY_JAZZCASH_NUMBER, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_JAZZCASH_NUMBER, value.trim()).apply() }

    var bankDetails: String
        get() = prefs.getString(KEY_BANK_DETAILS, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_BANK_DETAILS, value.trim()).apply() }

    var deviceImei: String
        get() = prefs.getString(KEY_DEVICE_IMEI, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_DEVICE_IMEI, value.trim()).apply() }

    var consentAccepted: Boolean
        get() = prefs.getBoolean(KEY_CONSENT, false)
        set(value) { prefs.edit().putBoolean(KEY_CONSENT, value).apply() }

    var consentVersion: String
        get() = prefs.getString(KEY_CONSENT_VERSION, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_CONSENT_VERSION, value).apply() }

    var locationSharingEnabled: Boolean
        get() = prefs.getBoolean(KEY_LOCATION_SHARING_ENABLED, false) &&
            (locationSharingRequired ||
                prefs.getString(KEY_LOCATION_CONSENT_VERSION, "") == LOCATION_CONSENT_VERSION)
        set(value) {
            prefs.edit()
                .putBoolean(KEY_LOCATION_SHARING_ENABLED, value)
                .putString(
                    KEY_LOCATION_CONSENT_VERSION,
                    if (value && !locationSharingRequired) LOCATION_CONSENT_VERSION else "",
                )
                .apply()
        }

    var locationSharingRequired: Boolean
        get() = prefs.getBoolean(KEY_LOCATION_SHARING_REQUIRED, false)
        set(value) { prefs.edit().putBoolean(KEY_LOCATION_SHARING_REQUIRED, value).apply() }

    var graceUnlockUntil: String
        get() = prefs.getString(KEY_GRACE_UNLOCK_UNTIL, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_GRACE_UNLOCK_UNTIL, value).apply() }

    var pendingReleaseCommandId: String
        get() = prefs.getString(KEY_PENDING_RELEASE_COMMAND, "").orEmpty()
        set(value) {
            if (value.isBlank()) prefs.edit().remove(KEY_PENDING_RELEASE_COMMAND).apply()
            else prefs.edit().putString(KEY_PENDING_RELEASE_COMMAND, value).apply()
        }

    var cachedStatus: String
        get() = prefs.getString(KEY_STATUS, "Pending").orEmpty()
        set(value) { prefs.edit().putString(KEY_STATUS, value).apply() }

    var nextDueDate: String
        get() = prefs.getString(KEY_DUE_DATE, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_DUE_DATE, value).apply() }

    var nextDueAt: String
        get() = prefs.getString(KEY_NEXT_DUE_AT, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_NEXT_DUE_AT, value).apply() }

    var graceDays: Int
        get() = prefs.getInt(KEY_GRACE_DAYS, 0)
        set(value) { prefs.edit().putInt(KEY_GRACE_DAYS, value.coerceIn(0, 365)).apply() }

    var gracePeriodHours: Int
        get() = prefs.getInt(KEY_GRACE_PERIOD_HOURS, graceDays * 24)
        set(value) {
            prefs.edit().putInt(KEY_GRACE_PERIOD_HOURS, value.coerceIn(0, 8760)).apply()
        }

    var maxOfflineHours: Int
        get() = prefs.getInt(KEY_MAX_OFFLINE_HOURS, DEFAULT_MAX_OFFLINE_HOURS)
        set(value) {
            prefs.edit().putInt(KEY_MAX_OFFLINE_HOURS, value.coerceIn(1, 8760)).apply()
        }

    var lastSuccessfulCheckInAt: Long
        get() = prefs.getLong(KEY_LAST_SUCCESSFUL_CHECK_IN, 0L)
        set(value) { prefs.edit().putLong(KEY_LAST_SUCCESSFUL_CHECK_IN, value).apply() }

    var lastSuccessfulCheckInElapsedRealtime: Long
        get() = prefs.getLong(KEY_LAST_SUCCESSFUL_CHECK_IN_ELAPSED, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_SUCCESSFUL_CHECK_IN_ELAPSED, value).apply()
        }

    var lockMessage: String
        get() = prefs.getString(KEY_LOCK_MESSAGE, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_LOCK_MESSAGE, value).apply() }

    var lastSyncedAt: String
        get() = prefs.getString(KEY_LAST_SYNC, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_LAST_SYNC, value).apply() }

    var trustedServerEpochMillis: Long
        get() = prefs.getLong(KEY_SERVER_TIME, 0L)
        set(value) { prefs.edit().putLong(KEY_SERVER_TIME, value).apply() }

    var trustedElapsedRealtime: Long
        get() = prefs.getLong(KEY_ELAPSED_TIME, 0L)
        set(value) { prefs.edit().putLong(KEY_ELAPSED_TIME, value).apply() }

    var deviceToken: String?
        get() = readSecret(KEY_DEVICE_TOKEN)
        set(value) {
            if (value.isNullOrBlank()) {
                securePrefs.edit().remove(KEY_DEVICE_TOKEN_IV).remove(KEY_DEVICE_TOKEN_DATA).apply()
            } else {
                writeSecret(KEY_DEVICE_TOKEN, value)
            }
        }

    var enrollmentToken: String?
        get() = readSecret(KEY_ENROLLMENT_TOKEN)
        set(value) {
            if (value.isNullOrBlank()) {
                securePrefs.edit()
                    .remove("${KEY_ENROLLMENT_TOKEN}_iv")
                    .remove("${KEY_ENROLLMENT_TOKEN}_data")
                    .apply()
            } else {
                writeSecret(KEY_ENROLLMENT_TOKEN, value)
            }
        }

    var offlinePinSeed: String?
        get() = readSecret(KEY_OFFLINE_PIN_SEED)
        set(value) {
            if (value.isNullOrBlank()) {
                securePrefs.edit().remove("${KEY_OFFLINE_PIN_SEED}_iv")
                    .remove("${KEY_OFFLINE_PIN_SEED}_data").apply()
            } else {
                writeSecret(KEY_OFFLINE_PIN_SEED, value)
            }
        }

    var offlineReleasePassword: String?
        get() = readSecret(KEY_OFFLINE_RELEASE_PASSWORD)
        set(value) {
            if (value.isNullOrBlank()) {
                securePrefs.edit()
                    .remove("${KEY_OFFLINE_RELEASE_PASSWORD}_iv")
                    .remove("${KEY_OFFLINE_RELEASE_PASSWORD}_data")
                    .apply()
            } else {
                writeSecret(KEY_OFFLINE_RELEASE_PASSWORD, value)
            }
        }

    var offlineReleasePasswordHash: String?
        get() = readSecret(KEY_OFFLINE_RELEASE_PASSWORD_HASH)
        set(value) {
            if (value.isNullOrBlank()) {
                securePrefs.edit()
                    .remove("${KEY_OFFLINE_RELEASE_PASSWORD_HASH}_iv")
                    .remove("${KEY_OFFLINE_RELEASE_PASSWORD_HASH}_data")
                    .apply()
            } else {
                writeSecret(KEY_OFFLINE_RELEASE_PASSWORD_HASH, value)
            }
        }

    var pendingOfflineRelease: Boolean
        get() = prefs.getBoolean(KEY_PENDING_OFFLINE_RELEASE, false)
        set(value) { prefs.edit().putBoolean(KEY_PENDING_OFFLINE_RELEASE, value).apply() }

    var offlineReleaseBlockedUntil: Long
        get() = prefs.getLong(KEY_RELEASE_BLOCKED_UNTIL, 0L)
        private set(value) { prefs.edit().putLong(KEY_RELEASE_BLOCKED_UNTIL, value).apply() }

    var offlineReleaseFailureCount: Int
        get() = prefs.getInt(KEY_RELEASE_FAILURE_COUNT, 0)
        private set(value) { prefs.edit().putInt(KEY_RELEASE_FAILURE_COUNT, value).apply() }

    var lastAcceptedPinSlot: Long
        get() = prefs.getLong(KEY_LAST_PIN_SLOT, -1L)
        private set(value) { prefs.edit().putLong(KEY_LAST_PIN_SLOT, value).apply() }

    var offlinePinBlockedUntil: Long
        get() = prefs.getLong(KEY_PIN_BLOCKED_UNTIL, 0L)
        private set(value) { prefs.edit().putLong(KEY_PIN_BLOCKED_UNTIL, value).apply() }

    var offlinePinFailureCount: Int
        get() = prefs.getInt(KEY_PIN_FAILURE_COUNT, 0)
        private set(value) { prefs.edit().putInt(KEY_PIN_FAILURE_COUNT, value).apply() }

    var offlineUnlockUntil: Long
        get() = prefs.getLong(KEY_OFFLINE_UNLOCK_UNTIL, 0L)
        set(value) { prefs.edit().putLong(KEY_OFFLINE_UNLOCK_UNTIL, value).apply() }

    fun isOfflineUnlockActive(): Boolean = trustedNowEpochMillis() < offlineUnlockUntil

    fun trustedNowEpochMillis(): Long {
        val serverEpoch = trustedServerEpochMillis
        val syncedElapsed = trustedElapsedRealtime
        val elapsedNow = SystemClock.elapsedRealtime()
        return if (serverEpoch > 0 && syncedElapsed > 0 && elapsedNow >= syncedElapsed) {
            serverEpoch + (elapsedNow - syncedElapsed)
        } else {
            maxOf(System.currentTimeMillis(), serverEpoch)
        }
    }

    fun acceptEnforcementSchedule(response: JSONObject) {
        val dueAt = response.optString("nextDueAt", "")
        nextDueAt = dueAt.takeUnless { it.isBlank() || it == "null" }.orEmpty()
        val device = response.optJSONObject("device")
        val fallbackGraceHours = device?.optInt("graceDays", graceDays)
            ?.coerceAtLeast(0)
            ?.times(24)
            ?: gracePeriodHours
        gracePeriodHours = response.optInt("gracePeriodHours", fallbackGraceHours)
        maxOfflineHours = response.optInt("maxOfflineHours", DEFAULT_MAX_OFFLINE_HOURS)

        val serverTimestamp = response.optLong("serverTimestamp", 0L).takeIf { it > 0L }
            ?: runCatching {
                Instant.parse(response.optString("serverTime")).toEpochMilli()
            }.getOrNull()
            ?: return
        val elapsedRealtime = SystemClock.elapsedRealtime()
        trustedServerEpochMillis = serverTimestamp
        trustedElapsedRealtime = elapsedRealtime
        lastSuccessfulCheckInAt = serverTimestamp
        lastSuccessfulCheckInElapsedRealtime = elapsedRealtime
    }

    fun successfulCheckInAgeMillis(nowEpochMillis: Long = trustedNowEpochMillis()): Long {
        val elapsedAnchor = lastSuccessfulCheckInElapsedRealtime
        val elapsedNow = SystemClock.elapsedRealtime()
        return if (lastSuccessfulCheckInAt > 0L && elapsedAnchor > 0L && elapsedNow >= elapsedAnchor) {
            elapsedNow - elapsedAnchor
        } else if (lastSuccessfulCheckInAt > 0L) {
            (nowEpochMillis - lastSuccessfulCheckInAt).coerceAtLeast(0L)
        } else {
            0L
        }
    }

    var frpAccountIds: List<String>
        get() = readSecret(KEY_FRP_ACCOUNT_IDS)
            ?.let { raw ->
                runCatching {
                    val values = JSONArray(raw)
                    (0 until values.length()).mapNotNull { index ->
                        values.optString(index).takeIf { it.matches(Regex("^[0-9]{21}$")) }
                    }
                }.getOrDefault(emptyList())
            }
            ?: emptyList()
        set(value) {
            val accountIds = value.distinct().filter { it.matches(Regex("^[0-9]{21}$")) }
            if (accountIds.isEmpty()) {
                securePrefs.edit()
                    .remove("${KEY_FRP_ACCOUNT_IDS}_iv")
                    .remove("${KEY_FRP_ACCOUNT_IDS}_data")
                    .apply()
            } else {
                writeSecret(KEY_FRP_ACCOUNT_IDS, JSONArray(accountIds).toString())
            }
        }

    fun mayTryOfflinePin(): Boolean = trustedNowEpochMillis() >= offlinePinBlockedUntil

    fun recordOfflinePinFailure(): Int {
        if (!mayTryOfflinePin()) return 0
        val failures = offlinePinFailureCount + 1
        return if (failures >= MAX_OFFLINE_PIN_FAILURES) {
            offlinePinFailureCount = 0
            offlinePinBlockedUntil = trustedNowEpochMillis() + OFFLINE_PIN_LOCKOUT_MS
            MAX_OFFLINE_PIN_FAILURES
        } else {
            offlinePinFailureCount = failures
            failures
        }
    }

    fun acceptOfflinePinSlot(slot: Long): Boolean {
        if (!mayTryOfflinePin() || slot <= lastAcceptedPinSlot) return false
        lastAcceptedPinSlot = slot
        offlinePinFailureCount = 0
        offlinePinBlockedUntil = 0L
        offlineUnlockUntil = trustedNowEpochMillis() + OFFLINE_UNLOCK_WINDOW_MS
        return true
    }

    fun mayTryOfflineReleasePassword(): Boolean =
        trustedNowEpochMillis() >= offlineReleaseBlockedUntil

    fun recordOfflineReleasePasswordFailure(): Int {
        if (!mayTryOfflineReleasePassword()) return 0
        val failures = offlineReleaseFailureCount + 1
        return if (failures >= MAX_OFFLINE_RELEASE_FAILURES) {
            offlineReleaseFailureCount = 0
            offlineReleaseBlockedUntil =
                trustedNowEpochMillis() + OFFLINE_RELEASE_LOCKOUT_MS
            MAX_OFFLINE_RELEASE_FAILURES
        } else {
            offlineReleaseFailureCount = failures
            failures
        }
    }

    fun clearOfflineReleasePasswordFailures() {
        offlineReleaseFailureCount = 0
        offlineReleaseBlockedUntil = 0L
    }

    fun acceptServerExtras(response: JSONObject): Boolean {
        val previousFrpAccountIds = frpAccountIds
        response.optJSONArray("frpAccountIds")?.let { values ->
            frpAccountIds = (0 until values.length())
                .mapNotNull { index -> values.optString(index).takeIf(String::isNotBlank) }
        }
        val frpAccountIdsChanged = previousFrpAccountIds.toSet() != frpAccountIds.toSet()
        graceUnlockUntil = response.optString("graceUnlockUntil", "")
            .takeUnless { it.isBlank() || it == "null" }
            .orEmpty()
        response.optString("offlinePinSeed")
            .takeIf { it.isNotBlank() && it != "null" }
            ?.let { offlinePinSeed = it }
        response.optString("offlineReleasePassword")
            .takeIf { it.isNotBlank() && it != "null" }
            ?.let { offlineReleasePassword = it }
        response.optString("offlineReleasePasswordHash")
            .takeIf { it.isNotBlank() && it != "null" }
            ?.let { offlineReleasePasswordHash = it }
        val payment = response.optJSONObject("shopPaymentDetails") ?: return frpAccountIdsChanged
        shopName = payment.optString("shopName").trim().ifBlank { shopName }
        shopPhone = payment.optString("supportPhone").trim().ifBlank { shopPhone }
        easypaisaAccountName = payment.optString("easypaisaAccountName", "")
        easypaisaNumber = payment.optString("easypaisaNumber", "")
        jazzcashAccountName = payment.optString("jazzcashAccountName", "")
        jazzcashNumber = payment.optString("jazzcashNumber", "")
        bankDetails = payment.optString("bankDetails", "")
        paymentInstructions = payment.optString("paymentInstructions")
            .trim()
            .ifBlank { paymentInstructions }
        return frpAccountIdsChanged
    }

    fun clearEnrollment() {
        deviceToken = null
        enrollmentToken = null
        offlinePinSeed = null
        offlineReleasePassword = null
        offlineReleasePasswordHash = null
        frpAccountIds = emptyList()
        locationSharingRequired = false
        locationSharingEnabled = false
        deviceImei = ""
        consentAccepted = false
        consentVersion = ""
        graceUnlockUntil = ""
        pendingReleaseCommandId = ""
        pendingOfflineRelease = false
        prefs.edit()
            .remove(KEY_STATUS)
            .remove(KEY_DUE_DATE)
            .remove(KEY_NEXT_DUE_AT)
            .remove(KEY_GRACE_DAYS)
            .remove(KEY_GRACE_PERIOD_HOURS)
            .remove(KEY_MAX_OFFLINE_HOURS)
            .remove(KEY_LAST_SUCCESSFUL_CHECK_IN)
            .remove(KEY_LAST_SUCCESSFUL_CHECK_IN_ELAPSED)
            .remove(KEY_LAST_SYNC)
            .remove(KEY_LAST_PIN_SLOT)
            .remove(KEY_PIN_BLOCKED_UNTIL)
            .remove(KEY_PIN_FAILURE_COUNT)
            .remove(KEY_RELEASE_BLOCKED_UNTIL)
            .remove(KEY_RELEASE_FAILURE_COUNT)
            .remove(KEY_OFFLINE_UNLOCK_UNTIL)
            .apply()
    }

    private fun writeSecret(name: String, value: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        securePrefs.edit()
            .putString("${name}_iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putString("${name}_data", Base64.encodeToString(encrypted, Base64.NO_WRAP))
            .apply()
    }

    private fun readSecret(name: String): String? {
        val ivText = securePrefs.getString("${name}_iv", null) ?: return null
        val dataText = securePrefs.getString("${name}_data", null) ?: return null
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                getOrCreateKey(),
                GCMParameterSpec(128, Base64.decode(ivText, Base64.NO_WRAP)),
            )
            String(cipher.doFinal(Base64.decode(dataText, Base64.NO_WRAP)), Charsets.UTF_8)
        }.getOrNull()
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(keyAlias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance("AES", "AndroidKeyStore")
        generator.init(
            android.security.keystore.KeyGenParameterSpec.Builder(
                keyAlias,
                android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or
                    android.security.keystore.KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }

    private fun normalizeBaseUrl(value: String): String {
        var normalized = value.trim().trimEnd('/')
        listOf("/api/agent/check-in", "/api/agent/enroll", "/api").forEach { suffix ->
            if (normalized.endsWith(suffix, ignoreCase = true)) {
                normalized = normalized.dropLast(suffix.length).trimEnd('/')
            }
        }
        if (normalized.equals("https://your-server.example", ignoreCase = true)) {
            return BuildConfig.DEFAULT_SERVER_URL
        }
        val uri = Uri.parse(normalized)
        if (
            uri.scheme.equals("https", ignoreCase = true) &&
            uri.host.equals("srinstallment.com", ignoreCase = true)
        ) {
            return BuildConfig.DEFAULT_SERVER_URL
        }
        return normalized
    }

    companion object {
        const val OFFLINE_UNLOCK_WINDOW_MS = 30 * 60 * 1000L
        const val DEFAULT_MAX_OFFLINE_HOURS = 168
        const val CONSENT_VERSION = "lockguard-device-management-v2"
        const val LOCATION_CONSENT_VERSION = "lockguard-location-v1"
        private const val MAX_OFFLINE_PIN_FAILURES = 5
        private const val OFFLINE_PIN_LOCKOUT_MS = 5 * 60 * 1000L
        private const val MAX_OFFLINE_RELEASE_FAILURES = 5
        private const val OFFLINE_RELEASE_LOCKOUT_MS = 5 * 60 * 1000L
        private const val KEY_SERVER_URL = "server_base_url"
        private const val KEY_SHOP_PHONE = "shop_phone"
        private const val KEY_PAYMENT_INFO = "payment_info"
        private const val KEY_SHOP_NAME = "shop_name"
        private const val KEY_EASYPAISA_NAME = "easypaisa_account_name"
        private const val KEY_EASYPAISA_NUMBER = "easypaisa_number"
        private const val KEY_JAZZCASH_NAME = "jazzcash_account_name"
        private const val KEY_JAZZCASH_NUMBER = "jazzcash_number"
        private const val KEY_BANK_DETAILS = "bank_details"
        private const val KEY_DEVICE_IMEI = "device_imei"
        private const val KEY_LAST_PIN_SLOT = "last_accepted_pin_slot"
        private const val KEY_PIN_BLOCKED_UNTIL = "offline_pin_blocked_until"
        private const val KEY_PIN_FAILURE_COUNT = "offline_pin_failure_count"
        private const val KEY_OFFLINE_UNLOCK_UNTIL = "offline_unlock_until"
        private const val KEY_CONSENT = "consent_accepted"
        private const val KEY_CONSENT_VERSION = "consent_version"
        private const val KEY_LOCATION_SHARING_ENABLED = "location_sharing_enabled"
        private const val KEY_LOCATION_SHARING_REQUIRED = "location_sharing_required"
        private const val KEY_LOCATION_CONSENT_VERSION = "location_consent_version"
        private const val KEY_LOCATION_CONSENT_MIGRATION_V2 = "location_consent_migration_v2"
        private const val KEY_GRACE_UNLOCK_UNTIL = "grace_unlock_until"
        private const val KEY_PENDING_RELEASE_COMMAND = "pending_release_command"
        private const val KEY_STATUS = "cached_status"
        private const val KEY_DUE_DATE = "next_due_date"
        private const val KEY_NEXT_DUE_AT = "next_due_at"
        private const val KEY_GRACE_DAYS = "grace_days"
        private const val KEY_GRACE_PERIOD_HOURS = "grace_period_hours"
        private const val KEY_MAX_OFFLINE_HOURS = "max_offline_hours"
        private const val KEY_LAST_SUCCESSFUL_CHECK_IN = "last_successful_check_in_at"
        private const val KEY_LAST_SUCCESSFUL_CHECK_IN_ELAPSED =
            "last_successful_check_in_elapsed_realtime"
        private const val KEY_LOCK_MESSAGE = "lock_message"
        private const val KEY_LAST_SYNC = "last_synced_at"
        private const val KEY_SERVER_TIME = "server_time_ms"
        private const val KEY_ELAPSED_TIME = "elapsed_time_ms"
        private const val KEY_DEVICE_TOKEN = "device_token"
        private const val KEY_ENROLLMENT_TOKEN = "enrollment_token"
        private const val KEY_DEVICE_TOKEN_IV = "device_token_iv"
        private const val KEY_DEVICE_TOKEN_DATA = "device_token_data"
        private const val KEY_OFFLINE_PIN_SEED = "offline_pin_seed"
        private const val KEY_OFFLINE_RELEASE_PASSWORD = "offline_release_password"
        private const val KEY_OFFLINE_RELEASE_PASSWORD_HASH = "offline_release_password_hash"
        private const val KEY_FRP_ACCOUNT_IDS = "frp_account_ids"
        private const val KEY_PENDING_OFFLINE_RELEASE = "pending_offline_release"
        private const val KEY_RELEASE_BLOCKED_UNTIL = "offline_release_blocked_until"
        private const val KEY_RELEASE_FAILURE_COUNT = "offline_release_failure_count"
    }
}
