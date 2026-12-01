package app.instashops.deviceguard

import android.content.Context
import android.content.Intent

enum class AgentReleaseResult {
    CONFIRMED,
    ACKNOWLEDGMENT_PENDING,
    FAILED,
}

class AgentReleaseProcessor(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = AgentPrefs(appContext)
    private val policy = DevicePolicyController(appContext)

    fun complete(commandId: String): AgentReleaseResult {
        if (commandId.isBlank()) return AgentReleaseResult.FAILED
        prefs.pendingReleaseCommandId = commandId
        // Device Owner removal can close the app on some Android builds.
        // Persist a retry first so the release acknowledgment can still reach
        // the server after this process stops.
        SyncScheduler.enqueueReleaseAcknowledgmentRetry(appContext)

        val released = if (policy.isDeviceOwner()) {
            policy.releaseDeviceOwner()
        } else {
            // A prior attempt may have removed Device Owner before the process
            // stopped. The persisted command ID records that the server authorized it.
            true
        }
        if (!released) {
            policy.applyConsentedPolicies()
            prefs.pendingReleaseCommandId = ""
            runCatching {
                AgentApiClient(appContext).reportCommand(
                    commandId,
                    applied = false,
                    details = "Android did not allow Device Owner removal; the management restrictions were restored.",
                )
            }
            return AgentReleaseResult.FAILED
        }

        prefs.consentAccepted = false
        prefs.consentVersion = ""
        prefs.cachedStatus = "Released"
        prefs.graceUnlockUntil = ""
        SyncScheduler.cancelGraceUnlockExpiry(appContext)
        LockNotifications.dismiss(appContext)
        appContext.sendBroadcast(
            Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                .setPackage(appContext.packageName),
        )

        val result = runCatching {
            AgentApiClient(appContext).reportCommand(commandId, applied = true)
        }
        val alreadyFinalized = result.exceptionOrNull()?.message
            ?.lowercase()
            ?.let { "invalid or released" in it || "already been completed" in it }
            ?: false
        if (result.isSuccess || alreadyFinalized) {
            prefs.clearEnrollment()
            prefs.cachedStatus = "Released"
            return AgentReleaseResult.CONFIRMED
        }

        // Keep the credential and command ID only to retry the server acknowledgment.
        // Device Owner has already been removed and no policies are reapplied.
        prefs.pendingReleaseCommandId = commandId
        return AgentReleaseResult.ACKNOWLEDGMENT_PENDING
    }
}
