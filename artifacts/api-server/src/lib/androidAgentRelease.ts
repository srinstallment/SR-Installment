import { eq } from "drizzle-orm";
import { db, workspaceSettingsTable } from "@workspace/db";
import { logger } from "./logger";
import {
  CANONICAL_ANDROID_AGENT_APK_URL,
  isLegacyAndroidAgentApkUrl,
} from "./androidAgentUrls";

export const CURRENT_ANDROID_AGENT_RELEASE = {
  id: "2d90a4e2690f48345bf7b87f657244e4a7ab6c8664ccb25f42f20176b27aa18c",
  apkUrl: CANONICAL_ANDROID_AGENT_APK_URL,
  signatureChecksum: "6Sq5OhUj5aufL5kSo0qrM7wwrfrPd8pNdaFhi1dcn8I",
};

export async function syncAndroidAgentReleaseSettings(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;

  const [existing] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, 1))
    .limit(1);

  const settings = existing?.settings ?? {};
  const releaseChanged =
    settings.androidAgentReleaseId !== CURRENT_ANDROID_AGENT_RELEASE.id;
  const oldApkUrl =
    typeof settings.androidAgentApkUrl === "string"
      ? settings.androidAgentApkUrl
      : "";
  const needsDomainMigration = isLegacyAndroidAgentApkUrl(oldApkUrl);
  if (!releaseChanged && !needsDomainMigration) {
    return;
  }

  const updatedSettings = {
    ...settings,
    ...(releaseChanged
      ? {
          androidAgentApkUrl: CURRENT_ANDROID_AGENT_RELEASE.apkUrl,
          androidAgentSignatureChecksum:
            CURRENT_ANDROID_AGENT_RELEASE.signatureChecksum,
          androidAgentReleaseId: CURRENT_ANDROID_AGENT_RELEASE.id,
        }
      : { androidAgentApkUrl: CURRENT_ANDROID_AGENT_RELEASE.apkUrl }),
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
