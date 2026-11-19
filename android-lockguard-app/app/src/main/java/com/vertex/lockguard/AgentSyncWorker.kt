package com.vertex.lockguard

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
        if (!prefs.consentAccepted || !policy.isDeviceOwner()) return Result.success()

        var serverReached = false
        try {
            if (prefs.deviceToken != null) {
                val response = AgentApiClient(applicationContext).checkIn()
                serverReached = true
                acceptServerState(response)
                processCommands(response)
            }
        } catch (_: Exception) {
            // Preserve the last authenticated schedule and still run its
            // offline date check. Never log bearer tokens or request bodies.
        }

        if (!serverReached) {
            applyCachedOfflineSchedule()
        }
        return Result.success()
    }

    private fun acceptServerState(response: JSONObject) {
        val device = response.optJSONObject("device") ?: return
        prefs.acceptServerExtras(response)
        val serverTime = parseInstant(response.optString("serverTime"))
        if (serverTime != null) {
            prefs.trustedServerEpochMillis = serverTime.toEpochMilli()
            prefs.trustedElapsedRealtime = SystemClock.elapsedRealtime()
        }
        val status = device.optString("status", "Pending")
        prefs.cachedStatus = status
        prefs.nextDueDate = device.optString("nextDueDate", "").take(10)
        prefs.graceDays = device.optInt("graceDays", 0)
        prefs.lockMessage = device.optString("lockMessage", "")
        prefs.lastSyncedAt = serverTime?.toString() ?: Instant.now().toString()

        if ((status == "Locked" || status == "Lock Queued") && !prefs.isOfflineUnlockActive()) {
            LockNotifications.show(applicationContext)
            policy.lockNow()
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
                        LockNotifications.dismiss(applicationContext)
                        applicationContext.sendBroadcast(
                            Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                                .setPackage(applicationContext.packageName),
                        )
                        true
                    }
                    "release" -> {
                        prefs.cachedStatus = "Released"
                        LockNotifications.dismiss(applicationContext)
                        val released = policy.releaseRestrictions()
                        if (released) {
                            applicationContext.sendBroadcast(
                                Intent(DeviceEvents.ACTION_UNLOCK_OR_RELEASE)
                                    .setPackage(applicationContext.packageName),
                            )
                        }
                        released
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

    private fun applyCachedOfflineSchedule() {
        val currentStatus = prefs.cachedStatus
        if (currentStatus == "Released" || currentStatus == "Pending") return
        if (currentStatus == "Locked") {
            if (!prefs.isOfflineUnlockActive()) {
                LockNotifications.show(applicationContext)
                policy.lockNow()
            }
            return
        }
        val due = runCatching { LocalDate.parse(prefs.nextDueDate) }.getOrNull() ?: return
        val estimatedNow = trustedNow()
        val lockAfter = due.plusDays(prefs.graceDays.toLong())
        if (estimatedNow.atOffset(ZoneOffset.UTC).toLocalDate().isAfter(lockAfter)) {
            prefs.cachedStatus = "Locked"
            prefs.lockMessage = "The agreed grace period has ended. Connect to the server or contact the shop."
            LockNotifications.show(applicationContext)
            policy.lockNow()
        } else if (estimatedNow.atOffset(ZoneOffset.UTC).toLocalDate().isAfter(due)) {
            prefs.cachedStatus = "Grace Period"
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
}
