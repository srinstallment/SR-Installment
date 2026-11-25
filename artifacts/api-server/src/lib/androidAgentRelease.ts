import { eq } from "drizzle-orm";
import { db, workspaceSettingsTable } from "@workspace/db";
import { logger } from "./logger";

export const CURRENT_ANDROID_AGENT_RELEASE = {
  id: "f7676959793308d0dda8dd15c6d0026f5690d9c4998b28a7150104fe297ef178",
  apkUrl:
    "https://instashop-production-b72bfc65.up.railway.app/LockGuardAgent.apk",
  signatureChecksum: "mTeUs_o8CqxFZBfJIuFz2HRrDTw1BB2rwbL-ITlrlio",
};

export async function syncAndroidAgentReleaseSettings(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;

  const [existing] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, 1))
    .limit(1);

  const settings = existing?.settings ?? {};
  if (settings.androidAgentReleaseId === CURRENT_ANDROID_AGENT_RELEASE.id) {
    return;
  }

  const updatedSettings = {
    ...settings,
    androidAgentApkUrl: CURRENT_ANDROID_AGENT_RELEASE.apkUrl,
    androidAgentSignatureChecksum:
      CURRENT_ANDROID_AGENT_RELEASE.signatureChecksum,
    androidAgentReleaseId: CURRENT_ANDROID_AGENT_RELEASE.id,
  };

  await db
    .insert(workspaceSettingsTable)
    .values({ id: 1, settings: updatedSettings })
    .onConflictDoUpdate({
      target: workspaceSettingsTable.id,
      set: { settings: updatedSettings, updatedAt: new Date() },
    });

  logger.info(
    { releaseId: CURRENT_ANDROID_AGENT_RELEASE.id },
    "Android agent APK URL and QR signing checksum synchronized",
  );
}
