package app.instashops.deviceguard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (
            intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            intent.action == Intent.ACTION_TIME_CHANGED ||
            intent.action == Intent.ACTION_TIMEZONE_CHANGED
        ) {
            val prefs = AgentPrefs(context)
            if (
                prefs.consentAccepted &&
                prefs.consentVersion == AgentPrefs.CONSENT_VERSION &&
                DevicePolicyController(context).isDeviceOwner()
            ) {
                DevicePolicyController(context).applyConsentedPolicies()
                runCatching { java.time.Instant.parse(prefs.graceUnlockUntil) }
                    .getOrNull()
                    ?.let { SyncScheduler.enqueueGraceUnlockExpiry(context, it.toEpochMilli()) }
            }
            SyncScheduler.schedule(context)
            SyncScheduler.enqueueNow(context)
        }
    }
}
