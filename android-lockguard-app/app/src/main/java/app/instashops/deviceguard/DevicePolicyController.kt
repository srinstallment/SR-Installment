package app.instashops.deviceguard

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
        val prefs = AgentPrefs(context)
        if (
            !isDeviceOwner() ||
            !prefs.consentAccepted ||
            prefs.consentVersion != AgentPrefs.CONSENT_VERSION
        ) return false
        val applied = runCatching {
            policy.addUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
            policy.addUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
            policy.addUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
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
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES) }
            runCatching { policy.setLockTaskPackages(admin, emptyArray()) }
        }
        return applied
    }

    fun areConsentedPoliciesApplied(): Boolean {
        val prefs = AgentPrefs(context)
        if (
            !isDeviceOwner() ||
            !prefs.consentAccepted ||
            prefs.consentVersion != AgentPrefs.CONSENT_VERSION
        ) return false
        return runCatching {
            val restrictions = policy.getUserRestrictions(admin)
            restrictions.getBoolean(UserManager.DISALLOW_FACTORY_RESET) &&
                restrictions.getBoolean(UserManager.DISALLOW_SAFE_BOOT) &&
                restrictions.getBoolean(UserManager.DISALLOW_DEBUGGING_FEATURES) &&
                policy.isUninstallBlocked(admin, packageName) &&
                packageName in policy.getLockTaskPackages(admin)
        }.getOrDefault(false)
    }

    fun lockNow(): Boolean {
        if (!isDeviceOwner()) return false
        return runCatching {
            policy.lockNow()
            true
        }.getOrDefault(false)
    }

    fun enterKioskIfManaged() {
        val prefs = AgentPrefs(context)
        if (
            isDeviceOwner() &&
            prefs.consentAccepted &&
            prefs.consentVersion == AgentPrefs.CONSENT_VERSION
        ) {
            runCatching { policy.setLockTaskPackages(admin, arrayOf(packageName)) }
        }
    }

    fun releaseRestrictions(): Boolean {
        if (!isDeviceOwner()) return false
        return runCatching {
            policy.setUninstallBlocked(admin, packageName, false)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
            policy.setLockTaskPackages(admin, emptyArray())
            true
        }.getOrDefault(false)
    }

    /**
     * Called only after an authorized server release or a verified,
     * device-specific offline release password. Restrictions are removed before
     * asking Android to clear Device Owner.
     */
    fun releaseDeviceOwner(): Boolean {
        if (!isDeviceOwner()) return !AgentPrefs(context).consentAccepted
        if (!releaseRestrictions()) return false
        return runCatching {
            policy.clearDeviceOwnerApp(packageName)
            !isDeviceOwner()
        }.getOrDefault(false)
    }
}
