package app.instashops.deviceguard

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.net.Uri
import android.os.Bundle

class AdminPolicyComplianceActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        saveProvisioningExtras(intent.getBundleExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE))
        setResult(Activity.RESULT_OK)
        finish()
    }

    private fun saveProvisioningExtras(extras: Bundle?) {
        val serverUrl = extras?.getString(EXTRA_SERVER_URL)?.trim().orEmpty()
        val deviceToken = extras?.getString(EXTRA_DEVICE_TOKEN)?.trim().orEmpty()
        if (deviceToken.isBlank()) return

        val uri = runCatching { Uri.parse(serverUrl) }.getOrNull() ?: return
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.host.isNullOrBlank()) return

        AgentPrefs(applicationContext).apply {
            serverBaseUrl = serverUrl
            this.deviceToken = deviceToken
        }
    }

    private companion object {
        const val EXTRA_SERVER_URL = "server_url"
        const val EXTRA_DEVICE_TOKEN = "device_token"
    }
}
