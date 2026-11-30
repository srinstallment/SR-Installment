export const CANONICAL_ANDROID_AGENT_APK_URL =
  "https://www.srinstallment.com/LockGuardAgent.apk";

const LEGACY_ANDROID_AGENT_APK_URLS = new Set([
  "https://instashop-production-b72bfc65.up.railway.app/LockGuardAgent.apk",
  "https://sr-installment-production.up.railway.app/LockGuardAgent.apk",
]);

export function isLegacyAndroidAgentApkUrl(value: string): boolean {
  return LEGACY_ANDROID_AGENT_APK_URLS.has(value.trim().replace(/\/+$/, ""));
}
