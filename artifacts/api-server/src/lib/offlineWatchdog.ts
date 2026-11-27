export type OfflineAlertLevel = "online" | "warning" | "critical";

const WARNING_AFTER_HOURS = 48;
const CRITICAL_AFTER_HOURS = 72;

export function getOfflineAlertLevel(
  lastSyncedAt: Date | null,
  isEligible: boolean,
  now = Date.now(),
): OfflineAlertLevel {
  if (!isEligible) return "online";

  const hoursSinceLastSync = lastSyncedAt
    ? (now - lastSyncedAt.getTime()) / (60 * 60 * 1000)
    : Number.POSITIVE_INFINITY;

  if (hoursSinceLastSync >= CRITICAL_AFTER_HOURS) {
    return "critical";
  }
  if (hoursSinceLastSync >= WARNING_AFTER_HOURS) {
    return "warning";
  }
  return "online";
}
