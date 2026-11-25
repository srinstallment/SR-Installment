import { eq } from "drizzle-orm";
import { db, workspaceSettingsTable } from "@workspace/db";
import { logger } from "./logger";

export const CURRENT_ANDROID_AGENT_RELEASE = {
  id: "923581e70c6d8acd6e79c7a99f6ad6619649f9d4f2d4b7a0111d3e4d6be058ae",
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
