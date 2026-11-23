import { eq } from "drizzle-orm";
import { db, workspaceSettingsTable } from "@workspace/db";
import { logger } from "./logger";

export const CURRENT_ANDROID_AGENT_RELEASE = {
  id: "5f35e99bc4eeb53f8f36d5df76de3f95e27c871eba335098e60f5e9c22e1003c",
  apkUrl:
    "https://instashop-production-b72bfc65.up.railway.app/LockGuardAgent.apk",
  signatureChecksum:
    "mcLE1_CeetoRM_oXj8qn6V8XeusS8uzBU0imFPAdaGY",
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
