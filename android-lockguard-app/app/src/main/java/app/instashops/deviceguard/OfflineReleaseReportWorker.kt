package app.instashops.deviceguard

import android.content.Context
import android.content.Intent
import androidx.work.Worker
import androidx.work.WorkerParameters

class OfflineReleaseReportWorker(context: Context, params: WorkerParameters) :
    Worker(context, params) {
    private val prefs = AgentPrefs(context)

    override fun doWork(): Result {
        if (!prefs.pendingOfflineRelease) return Result.success()
        if (prefs.deviceToken.isNullOrBlank() || prefs.offlineReleasePassword.isNullOrBlank()) {
            return Result.failure()
        }

        return runCatching {
            AgentApiClient(applicationContext).reportOfflineRelease()
        }.fold(
            onSuccess = {
                prefs.clearEnrollment()
                prefs.cachedStatus = "Released"
                LockNotifications.dismiss(applicationContext)
                SyncScheduler.cancelGraceUnlockExpiry(applicationContext)
                applicationContext.sendBroadcast(
                    Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                        .setPackage(applicationContext.packageName),
                )
                Result.success()
            },
            onFailure = { Result.retry() },
        )
    }
}
