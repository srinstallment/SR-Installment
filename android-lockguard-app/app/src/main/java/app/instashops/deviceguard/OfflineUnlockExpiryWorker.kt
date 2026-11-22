package app.instashops.deviceguard

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

class OfflineUnlockExpiryWorker(
    context: Context,
    params: WorkerParameters,
) : Worker(context, params) {
    override fun doWork(): Result {
        val prefs = AgentPrefs(applicationContext)
        val policy = DevicePolicyController(applicationContext)
        if (
            !prefs.consentAccepted ||
            !policy.isDeviceOwner() ||
            prefs.cachedStatus != "Locked" ||
            prefs.isOfflineUnlockActive()
        ) {
            return Result.success()
        }
        LockNotifications.show(applicationContext)
        policy.lockNow()
        return Result.success()
    }
}
