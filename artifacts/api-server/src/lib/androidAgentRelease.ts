import { eq } from "drizzle-orm";
import { db, workspaceSettingsTable } from "@workspace/db";
import { logger } from "./logger";
import {
  CANONICAL_ANDROID_AGENT_APK_URL,
  isLegacyAndroidAgentApkUrl,
} from "./androidAgentUrls";

export const CURRENT_ANDROID_AGENT_RELEASE = {
  id: "24cadda690ee20a6076df16e374bc2381c023af02ebd6874df5677cb789cbcd7",
  apkUrl: CANONICAL_ANDROID_AGENT_APK_URL,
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
