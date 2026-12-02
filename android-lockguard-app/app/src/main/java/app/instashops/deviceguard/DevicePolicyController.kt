package app.instashops.deviceguard

import android.app.admin.DevicePolicyManager
import android.app.admin.FactoryResetProtectionPolicy
import android.os.Build
import android.os.Bundle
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

    fun applyConsentedPolicies(refreshFrpPolicy: Boolean = true): Boolean {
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
            policy.addUserRestriction(admin, UserManager.DISALLOW_CONFIG_LOCATION)
            if (!prefs.locationSharingEnabled) revokeLocationPermissions()

            policy.setUninstallBlocked(admin, packageName, true)
            policy.setLockTaskPackages(admin, arrayOf(packageName))
            val status = prefs.cachedStatus
            if (
                prefs.deviceToken != null &&
                status in setOf("Active", "Grace Period", "Locked", "Lock Queued")
            ) {
                if (refreshFrpPolicy) {
                    applyFactoryResetProtection(prefs.frpAccountIds)
                }
            }
            true
        }.getOrDefault(false)
        if (!applied) {
            // Avoid leaving a partially configured management state if one of
            // the Device Owner operations is rejected by the OS.
            runCatching { policy.setUninstallBlocked(admin, packageName, false) }
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET) }
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT) }
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES) }
            runCatching { policy.clearUserRestriction(admin, UserManager.DISALLOW_CONFIG_LOCATION) }
            
            runCatching { policy.setLockTaskPackages(admin, emptyArray()) }
            runCatching { clearFactoryResetProtection() }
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

    fun isFactoryResetProtectionActive(accountIds: List<String>): Boolean {
        if (!isDeviceOwner()) return false
        val validIds = accountIds.distinct().filter { it.matches(Regex("^[0-9]{21}$")) }
        if (validIds.isEmpty()) return false
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val currentPolicy = policy.getFactoryResetProtectionPolicy(admin)
                currentPolicy != null &&
                    currentPolicy.isFactoryResetProtectionEnabled &&
                    currentPolicy.factoryResetProtectionAccounts.containsAll(validIds)
            } else {
                val restrictions =
                    policy.getApplicationRestrictions(admin, GOOGLE_PLAY_SERVICES_PACKAGE)
                restrictions.getStringArray(FRP_ACCOUNT_IDS_RESTRICTION)
                    ?.toSet()
                    ?.containsAll(validIds) == true
            }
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
            clearLocationReportingForRelease()
            // Remove the configured anti-reset lock before Device Owner is cleared.
            clearFactoryResetProtection()
            policy.setUninstallBlocked(admin, packageName, false)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
            policy.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
                 policy.clearUserRestriction(admin, UserManager.DISALLOW_CONFIG_LOCATION)
                 
            policy.setLockTaskPackages(admin, emptyArray())
            true
        }.getOrDefault(false)
    }

    fun grantLocationPermissions(): Boolean {
        if (!isDeviceOwner()) return false
        val permissions = buildList {
            add(android.Manifest.permission.ACCESS_FINE_LOCATION)
            add(android.Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                add(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
        }
        val granted = permissions.all { permission ->
            runCatching {
                policy.getPermissionGrantState(admin, packageName, permission) ==
                    DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED ||
                    policy.setPermissionGrantState(
                        admin,
                        packageName,
                        permission,
                        DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED,
                    )
            }.getOrDefault(false)
        }
        if (!granted) revokeLocationPermissions()
        return granted
    }

    fun disableLocationReporting(): Boolean {
        if (AgentPrefs(context).locationSharingRequired) return false
        AgentPrefs(context).locationSharingEnabled = false
        return revokeLocationPermissions()
    }

    private fun clearLocationReportingForRelease(): Boolean {
        val prefs = AgentPrefs(context)
        prefs.locationSharingRequired = false
        prefs.locationSharingEnabled = false
        return revokeLocationPermissions()
    }

    private fun revokeLocationPermissions(): Boolean {
        if (!isDeviceOwner()) return false
        val permissions = buildList {
            add(android.Manifest.permission.ACCESS_FINE_LOCATION)
            add(android.Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                add(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
        }
        return permissions.all { permission ->
            runCatching {
                if (
                    policy.getPermissionGrantState(admin, packageName, permission) ==
                    DevicePolicyManager.PERMISSION_GRANT_STATE_DENIED
                ) {
                    true
                } else {
                    policy.setPermissionGrantState(
                        admin,
                        packageName,
                        permission,
                        DevicePolicyManager.PERMISSION_GRANT_STATE_DENIED,
                    )
                }
            }.getOrDefault(false)
        }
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

    private fun applyFactoryResetProtection(accountIds: List<String>) {
        val validIds = accountIds.distinct().filter { it.matches(Regex("^[0-9]{21}$")) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val frpPolicy = FactoryResetProtectionPolicy.Builder()
                .setFactoryResetProtectionAccounts(validIds)
                .setFactoryResetProtectionEnabled(validIds.isNotEmpty())
                .build()
            policy.setFactoryResetProtectionPolicy(admin, frpPolicy)
        } else {
            val restrictions = Bundle().apply {
                if (validIds.isNotEmpty()) {
                    putStringArray(FRP_ACCOUNT_IDS_RESTRICTION, validIds.toTypedArray())
                }
            }
            policy.setApplicationRestrictions(admin, GOOGLE_PLAY_SERVICES_PACKAGE, restrictions)
        }
    }

    private fun clearFactoryResetProtection() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val disabledPolicy = FactoryResetProtectionPolicy.Builder()
                .setFactoryResetProtectionAccounts(emptyList<String>())
                .setFactoryResetProtectionEnabled(false)
                .build()
            policy.setFactoryResetProtectionPolicy(admin, disabledPolicy)
        }
        policy.setApplicationRestrictions(admin, GOOGLE_PLAY_SERVICES_PACKAGE, Bundle())
    }

    private companion object {
        const val GOOGLE_PLAY_SERVICES_PACKAGE = "com.google.android.gms"
        const val FRP_ACCOUNT_IDS_RESTRICTION = "factoryResetProtectionAdmin"
    }
}
