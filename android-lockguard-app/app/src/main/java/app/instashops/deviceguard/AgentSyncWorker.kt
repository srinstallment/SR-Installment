package app.instashops.deviceguard

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

class AgentSyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    private val prefs = AgentPrefs(context)
    private val policy = DevicePolicyController(context)

    override fun doWork(): Result {
        val pendingReleaseId = prefs.pendingReleaseCommandId
        if (pendingReleaseId.isNotBlank()) {
            finishPendingRelease(pendingReleaseId)
            return Result.success()
        }
        if (prefs.pendingOfflineRelease) {
            SyncScheduler.enqueueOfflineReleaseReport(applicationContext)
            return Result.success()
        }
        if (!prefs.consentAccepted || !policy.isDeviceOwner()) return Result.success()

        var serverReached = false
        try {
            if (prefs.deviceToken != null) {
                policy.applyConsentedPolicies()
                val response = AgentApiClient(applicationContext).checkIn()
                serverReached = true
                acceptServerState(response)
                processCommands(response)
            }
        } catch (_: Exception) {
            // Preserve the last authenticated schedule and still run its
            // offline date check. Never log bearer tokens or request bodies.
        }

        applyCachedOfflineSchedule()
        return Result.success()
    }

    private fun acceptServerState(response: JSONObject) {
        val device = response.optJSONObject("device") ?: return
        val frpAccountIdsChanged = prefs.acceptServerExtras(response)
        prefs.acceptEnforcementSchedule(response)
        val serverTime = parseInstant(response.optString("serverTime"))
        if (serverTime != null) {
            prefs.lastSyncedAt = serverTime.toString()
        }
        val previousStatus = prefs.cachedStatus
        val status = device.optString("status", "Pending")
        prefs.cachedStatus = status
        prefs.nextDueDate = device.optString("nextDueDate", "").take(10)
        prefs.graceDays = device.optInt("graceDays", 0)
        prefs.lockMessage = device.optString("lockMessage", "")
        if (serverTime == null) prefs.lastSyncedAt = Instant.now().toString()
        if (
            device.has("locationSharingEnabled") &&
            !device.optBoolean("locationSharingEnabled", false) &&
            prefs.locationSharingEnabled
        ) {
            policy.disableLocationReporting()
        }
        policy.applyConsentedPolicies(
            refreshFrpPolicy = frpAccountIdsChanged || prefs.frpAccountIds.isNotEmpty(),
        )

        if (status == "Locked" && !prefs.isOfflineUnlockActive()) {
            LockNotifications.show(applicationContext)
            if (previousStatus != "Locked") policy.lockNow()
        } else if (status == "Active" || status == "Grace Period" || status == "Released") {
            LockNotifications.dismiss(applicationContext)
        } else if (prefs.isOfflineUnlockActive()) {
            LockNotifications.dismiss(applicationContext)
        }
    }

    private fun processCommands(response: JSONObject) {
        val commands = response.optJSONArray("pendingCommands") ?: return
        for (index in 0 until commands.length()) {
            val command = commands.optJSONObject(index) ?: continue
            val id = command.optString("id")
            val action = command.optString("action")
            if (id.isBlank()) continue
            val applied = runCatching {
                when (action) {
                    "lock" -> {
                        prefs.cachedStatus = "Locked"
                        prefs.lockMessage = command.optString("message", "")
                        LockNotifications.show(applicationContext)
                        policy.lockNow()
                    }
                    "unlock" -> {
                        prefs.cachedStatus = "Active"
                        prefs.graceUnlockUntil = ""
                        SyncScheduler.cancelGraceUnlockExpiry(applicationContext)
                        LockNotifications.dismiss(applicationContext)
                        applicationContext.sendBroadcast(
                            Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                                .setPackage(applicationContext.packageName),
                        )
                        true
                    }
                    "grace_unlock" -> {
                        val until = parseInstant(command.optString("message"))
                        if (until == null || until.toEpochMilli() <= prefs.trustedNowEpochMillis()) {
                            false
                        } else {
                            prefs.cachedStatus = "Active"
                            prefs.graceUnlockUntil = until.toString()
                            LockNotifications.dismiss(applicationContext)
                            applicationContext.sendBroadcast(
                                Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                                    .setPackage(applicationContext.packageName),
                            )
                            SyncScheduler.enqueueGraceUnlockExpiry(
                                applicationContext,
                                until.toEpochMilli(),
                            )
                            true
                        }
                    }
                    "release" -> {
                        prefs.pendingReleaseCommandId = id
                        finishPendingRelease(id)
                        return
                    }
                    "siren" -> {
                        LockNotifications.show(applicationContext)
                        true
                    }
                    else -> false
                }
            }.getOrDefault(false)
            runCatching {
                AgentApiClient(applicationContext).reportCommand(
                    commandId = id,
                    applied = applied,
                    details = if (applied) null else "Required Device Owner operation is unavailable.",
                )
            }
            if (!applied) return
        }
    }

    private fun finishPendingRelease(commandId: String) {
        prefs.pendingReleaseCommandId = commandId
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
                AgentApiClient(applicationContext).reportCommand(
                    commandId,
                    applied = false,
                    details = "Android did not allow Device Owner removal; the management restrictions were restored.",
                )
            }
            return
        }

        prefs.consentAccepted = false
        prefs.consentVersion = ""
        prefs.cachedStatus = "Released"
        prefs.graceUnlockUntil = ""
        SyncScheduler.cancelGraceUnlockExpiry(applicationContext)
        LockNotifications.dismiss(applicationContext)
        applicationContext.sendBroadcast(
            Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                .setPackage(applicationContext.packageName),
        )

        val result = runCatching {
            AgentApiClient(applicationContext).reportCommand(commandId, applied = true)
        }
        val releaseWasAlreadyFinalized = result.exceptionOrNull()?.message
            ?.lowercase()
            ?.let { "invalid or released" in it || "already been completed" in it }
            ?: false
        if (result.isSuccess || releaseWasAlreadyFinalized) {
            prefs.clearEnrollment()
            prefs.cachedStatus = "Released"
        } else {
            // Keep the device credential only long enough to retry this release
            // acknowledgement. No management policy is reapplied after release.
            prefs.pendingReleaseCommandId = commandId
        }
    }

    private fun applyCachedOfflineSchedule() {
        val currentStatus = prefs.cachedStatus
        if (
            currentStatus == "Released" ||
            currentStatus == "Pending" ||
            prefs.deviceToken == null ||
            !policy.isDeviceOwner()
        ) return
        val temporaryUnlockUntil = parseInstant(prefs.graceUnlockUntil)
        if (temporaryUnlockUntil != null) {
            if (trustedNow().isBefore(temporaryUnlockUntil)) return
            prefs.graceUnlockUntil = ""
        }
        if (prefs.isOfflineUnlockActive()) return
        if (currentStatus == "Locked") {
            LockNotifications.show(applicationContext)
            return
        }

        val now = prefs.trustedNowEpochMillis()
        val dueAt = parseInstant(prefs.nextDueAt)
            ?: runCatching {
                LocalDate.parse(prefs.nextDueDate)
                    .plusDays(1)
                    .atStartOfDay()
                    .toInstant(ZoneOffset.UTC)
            }.getOrNull()
        val graceMs = prefs.gracePeriodHours.toLong() * MILLIS_PER_HOUR
        if (dueAt != null && now > dueAt.toEpochMilli() + graceMs) {
            prefs.cachedStatus = "Locked"
            prefs.lockMessage = "The agreed grace period has ended. Connect to the server or contact the shop."
            LockNotifications.show(applicationContext)
            policy.lockNow()
            return
        }

        if (
            currentStatus in setOf("Active", "Grace Period") &&
            prefs.lastSuccessfulCheckInAt > 0L &&
            prefs.successfulCheckInAgeMillis(now) >
            prefs.maxOfflineHours.toLong() * MILLIS_PER_HOUR
        ) {
            prefs.cachedStatus = "Locked"
            prefs.lockMessage =
                "Device offline too long — connect to internet or enter Offline Unlock PIN."
            LockNotifications.show(applicationContext)
            policy.lockNow()
        }
    }

    /**
     * Uses server time plus monotonic elapsed time when the device has not
     * rebooted. After reboot Android's wall clock is used as a fallback; it
     * is not tamper-proof without platform/network time attestation.
     */
    private fun trustedNow(): Instant {
        val serverEpoch = prefs.trustedServerEpochMillis
        val syncedElapsed = prefs.trustedElapsedRealtime
        val nowElapsed = SystemClock.elapsedRealtime()
        return if (serverEpoch > 0 && syncedElapsed > 0 && nowElapsed >= syncedElapsed) {
            Instant.ofEpochMilli(serverEpoch + (nowElapsed - syncedElapsed))
        } else {
            Instant.now()
        }
    }

    private fun parseInstant(value: String): Instant? = try {
        Instant.parse(value)
    } catch (_: DateTimeParseException) {
        try {
            OffsetDateTime.parse(value).toInstant()
        } catch (_: DateTimeParseException) {
            null
        }
    }

    private companion object {
        const val MILLIS_PER_HOUR = 60L * 60L * 1000L
    }
}
