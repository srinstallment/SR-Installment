package com.vertex.lockguard

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.UserManager

/**
 * Device Owner operations are intentionally visible and enabled only after
 * the on-device management notice is accepted.
 */
class DevicePolicyController(private val context: Context) {
    private val policy = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val admin = ComponentName(context, MyDeviceAdminReceiver::class.java)
    private val packageName = context.packageName

    fun isDeviceOwner(): Boolean = policy.isDeviceOwnerApp(packageName)
    fun isAdminActive(): Boolean = policy.isAdminActive(admin)

    fun applyConsentedPolicies(): Boolean {
        if (!isDeviceOwner()) return false
        val applied = runCatching {
            policy.addUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
            policy.addUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
            policy.setUninstallBlocked(admin, packageName, true)
            policy.setLockTaskPackages(admin, arrayOf(packageName))
            true
        }.getOrDefault(false)
        if (!applied) {
            // Avoid leaving a partially configured management state if one of
            // the Device Owner operations is rejected by the OS.
            runCatching { policy.setUninstallBlocked(admin, packageName, false) }
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET) }
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT) }
            runCatching { policy.setLockTaskPackages(admin, emptyArray()) }
        }
        return applied
    }

    fun lockNow(): Boolean {
        if (!isDeviceOwner()) return false
        return runCatching {
            policy.lockNow()
            true
        }.getOrDefault(false)
    }

    fun enterKioskIfManaged() {
        if (isDeviceOwner() && AgentPrefs(context).consentAccepted) {
            runCatching { policy.setLockTaskPackages(admin, arrayOf(packageName)) }
        }
    }

    fun releaseRestrictions(): Boolean {
        if (!isDeviceOwner()) return false
        return runCatching {
            policy.setUninstallBlocked(admin, packageName, false)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
            policy.setLockTaskPackages(admin, emptyArray())
            true
        }.getOrDefault(false)
    }
}
