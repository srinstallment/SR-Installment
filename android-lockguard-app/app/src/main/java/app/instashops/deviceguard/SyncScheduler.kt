package app.instashops.deviceguard

import android.content.Context
import androidx.work.Constraints
import androidx.work.BackoffPolicy
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

object SyncScheduler {
    private const val PERIODIC_WORK = "lockguard-periodic-sync"
    private const val IMMEDIATE_WORK = "lockguard-immediate-sync"
    private const val OFFLINE_UNLOCK_EXPIRY_WORK = "lockguard-offline-unlock-expiry"
    private const val GRACE_UNLOCK_EXPIRY_WORK = "lockguard-grace-unlock-expiry"
    private const val OFFLINE_RELEASE_REPORT_WORK = "lockguard-offline-release-report"
    private const val RELEASE_ACKNOWLEDGMENT_RETRY_WORK = "lockguard-release-acknowledgment-retry"

    fun schedule(context: Context) {
        if (AgentPrefs(context).pendingOfflineRelease) {
            enqueueOfflineReleaseReport(context)
        }
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .build()
        val request = PeriodicWorkRequestBuilder<AgentSyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            PERIODIC_WORK,
            ExistingPeriodicWorkPolicy.UPDATE,
            request,
        )
    }

    fun enqueueNow(context: Context) {
        WorkManager.getInstance(context).enqueueUniqueWork(
            IMMEDIATE_WORK,
            ExistingWorkPolicy.KEEP,
            OneTimeWorkRequestBuilder<AgentSyncWorker>().build(),
        )
    }

    fun enqueueReleaseAcknowledgmentRetry(context: Context) {
        val request = OneTimeWorkRequestBuilder<AgentSyncWorker>()
            .setInitialDelay(30, TimeUnit.SECONDS)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            RELEASE_ACKNOWLEDGMENT_RETRY_WORK,
            ExistingWorkPolicy.KEEP,
            request,
        )
    }

    fun enqueueOfflineReleaseReport(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val request = OneTimeWorkRequestBuilder<OfflineReleaseReportWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            OFFLINE_RELEASE_REPORT_WORK,
            ExistingWorkPolicy.KEEP,
            request,
        )
    }

    fun enqueueOfflineUnlockExpiry(context: Context) {
        val request = OneTimeWorkRequestBuilder<OfflineUnlockExpiryWorker>()
            .setInitialDelay(AgentPrefs.OFFLINE_UNLOCK_WINDOW_MS, TimeUnit.MILLISECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            OFFLINE_UNLOCK_EXPIRY_WORK,
            ExistingWorkPolicy.REPLACE,
            request,
        )
    }

    fun enqueueGraceUnlockExpiry(context: Context, expiresAtEpochMillis: Long) {
        val delay = (expiresAtEpochMillis - AgentPrefs(context).trustedNowEpochMillis())
            .coerceAtLeast(0L)
        val request = OneTimeWorkRequestBuilder<GraceUnlockExpiryWorker>()
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            GRACE_UNLOCK_EXPIRY_WORK,
            ExistingWorkPolicy.REPLACE,
            request,
        )
    }

    fun cancelGraceUnlockExpiry(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(GRACE_UNLOCK_EXPIRY_WORK)
    }
}
