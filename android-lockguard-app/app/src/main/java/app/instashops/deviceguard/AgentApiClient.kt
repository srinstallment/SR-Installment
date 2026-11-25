package app.instashops.deviceguard

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class AgentApiClient(private val context: Context) {
    private val prefs = AgentPrefs(context)

    fun enroll(enrollmentToken: String, imei: String, model: String): JSONObject {
        val body = JSONObject()
            .put("enrollmentToken", enrollmentToken.trim())
            .put("imei", imei.trim())
            .put("model", model.trim().ifBlank { android.os.Build.MODEL })
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("consentVersion", AgentPrefs.CONSENT_VERSION)
        return request("/api/agent/enroll", body, bearerToken = null)
    }

    fun checkIn(): JSONObject {
        val token = prefs.deviceToken ?: error("This device has not been enrolled.")
        val body = JSONObject()
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("reportedDeviceStatus", prefs.cachedStatus)
            .put("offlinePinSeedReady", !prefs.offlinePinSeed.isNullOrBlank())
            .put("locationSharingEnabled", prefs.locationSharingEnabled)
        if (prefs.locationSharingEnabled) {
            body.put("locationConsentVersion", AgentPrefs.LOCATION_CONSENT_VERSION)
            DeviceLocationReporter.latest(context)?.let { location ->
                body.put("latitude", location.latitude)
                    .put("longitude", location.longitude)
                    .put("accuracy", location.accuracy)
                    .put("capturedAt", location.capturedAt)
            }
        }
        return request("/api/agent/check-in", body, token)
    }

    fun reportCommand(commandId: String, applied: Boolean, details: String? = null) {
        val token = prefs.deviceToken ?: return
        val body = JSONObject()
            .put("result", if (applied) "applied" else "failed")
        if (!details.isNullOrBlank()) body.put("details", details.take(500))
        request("/api/agent/commands/$commandId/result", body, token)
    }

    fun reportOfflineRelease(): Boolean {
        val token = prefs.deviceToken ?: error("This device has not been enrolled.")
        val password = prefs.offlineReleasePassword
            ?: error("Offline release credential is not available.")
        return try {
            request(
                "/api/agent/offline-release",
                JSONObject().put("offlineReleasePassword", password),
                token,
            )
            true
        } catch (error: Exception) {
            if (error.message?.contains("Device credential is invalid or released.") == true) {
                // The server may have finalized a remote release just before this
                // offline-release acknowledgement arrived.
                true
            } else {
                throw error
            }
        }
    }

    private fun request(path: String, body: JSONObject, bearerToken: String?): JSONObject {
        val base = prefs.serverBaseUrl.trim().trimEnd('/')
        require(base.startsWith("https://", ignoreCase = true)) {
            "Server URL must start with https://"
        }
        val connection = (URL("$base$path").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 12_000
            readTimeout = 15_000
            doOutput = true
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            if (!bearerToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
        }
        try {
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val statusCode = connection.responseCode
            val stream = if (statusCode in 200..299) connection.inputStream else connection.errorStream
            val responseText = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (statusCode !in 200..299) {
                val message = runCatching { JSONObject(responseText).optString("error") }.getOrNull()
                error(message?.takeIf(String::isNotBlank) ?: "Server returned HTTP $statusCode.")
            }
            return JSONObject(responseText)
        } finally {
            connection.disconnect()
        }
    }
}
