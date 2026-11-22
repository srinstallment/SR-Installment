package app.instashops.deviceguard

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

class GraceUnlockExpiryWorker(
    context: Context,
    params: WorkerParameters,
) : Worker(context, params) {
    override fun doWork(): Result {
        val prefs = AgentPrefs(applicationContext)
        val policy = DevicePolicyController(applicationContext)
        if (
            !prefs.consentAccepted ||
            prefs.consentVersion != AgentPrefs.CONSENT_VERSION ||
            !policy.isDeviceOwner()
        ) return Result.success()

        val until = runCatching { Instant.parse(prefs.graceUnlockUntil) }.getOrNull()
            ?: return Result.success()
        val now = prefs.trustedNowEpochMillis()
        if (now < until.toEpochMilli()) {
            SyncScheduler.enqueueGraceUnlockExpiry(applicationContext, until.toEpochMilli())
            return Result.success()
        }

        prefs.graceUnlockUntil = ""
        SyncScheduler.enqueueNow(applicationContext)

        // Online status must come from the ledger. Only enforce the cached due
        // date here when offline; a successful sync will use the current ledger.
        if (hasNetwork()) return Result.success()

        if (prefs.cachedStatus == "Released" || prefs.cachedStatus == "Pending") {
            return Result.success()
        }
        if (prefs.cachedStatus == "Locked") {
            LockNotifications.show(applicationContext)
            policy.lockNow()
            return Result.success()
        }

        val due = runCatching { LocalDate.parse(prefs.nextDueDate) }.getOrNull()
            ?: return Result.success()
        val today = Instant.ofEpochMilli(now).atOffset(ZoneOffset.UTC).toLocalDate()
        val lockAfter = due.plusDays(prefs.graceDays.toLong())
        if (today.isAfter(lockAfter)) {
            prefs.cachedStatus = "Locked"
            prefs.lockMessage = "The agreed grace period has ended. Connect to the server or contact the shop."
            LockNotifications.show(applicationContext)
            policy.lockNow()
        } else if (today.isAfter(due)) {
            prefs.cachedStatus = "Grace Period"
        }
        return Result.success()
    }

    private fun hasNetwork(): Boolean {
        val manager = applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE)
            as? ConnectivityManager ?: return false
        val network = manager.activeNetwork ?: return false
        val capabilities = manager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
