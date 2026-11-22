package app.instashops.deviceguard

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

class MyDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        val prefs = AgentPrefs(context)
        if (prefs.consentAccepted && prefs.consentVersion == AgentPrefs.CONSENT_VERSION) {
            DevicePolicyController(context).applyConsentedPolicies()
        }
        SyncScheduler.enqueueNow(context)
    }

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        super.onProfileProvisioningComplete(context, intent)
        val prefs = AgentPrefs(context)
        if (prefs.consentAccepted && prefs.consentVersion == AgentPrefs.CONSENT_VERSION) {
            DevicePolicyController(context).applyConsentedPolicies()
        }
        SyncScheduler.enqueueNow(context)
    }
}
