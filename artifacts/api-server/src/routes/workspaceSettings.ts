import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import {
  GetWorkspaceSettingsResponse,
  UpdateAndroidAgentSettingsBody,
  UpdateAndroidAgentSettingsResponse,
  UpdateWorkspaceSettingsBody,
  UpdateWorkspaceSettingsResponse,
} from "@workspace/api-zod";
import { db, workspaceSettingsTable } from "@workspace/db";
import { getEmailDeliveryStatus } from "../lib/emailDelivery";
import {
  normalizeShopName,
  PRODUCT_BRAND_NAME,
} from "../lib/brand";
import {
  DEFAULT_ANDROID_AGENT_COMPONENT_NAME,
  validateAndroidAgentQrSettings,
} from "../lib/androidProvisioning";
import { CANONICAL_ANDROID_AGENT_APK_URL } from "../lib/androidAgentUrls";

const router: IRouter = Router();
const settingsId = 1;

const defaultSettings = {
  businessName: PRODUCT_BRAND_NAME,
  ownerName: "",
  phone: "",
  email: "",
  city: "",
  currency: "PKR" as const,
  address: "",
  dateFormat: "DD/MM/YYYY" as const,
  timezone: process.env.SHOP_TIMEZONE || "Asia/Karachi",
  rowsPerPage: 20 as const,
  weekStart: "Monday" as const,
  paymentMethods: ["Cash", "Bank transfer", "JazzCash", "Easypaisa"] as (
    | "Cash"
    | "Bank transfer"
    | "JazzCash"
    | "Easypaisa"
    | "Card"
    | "Other"
  )[],
  receiptTitle: "Payment Receipt",
  receiptPhone: "",
  receiptFooter: "",
  showAddress: true,
  overdueAlerts: true,
  upcomingAlerts: true,
  manualReminders: true,
  emailOtpEnabled: false,
  androidAgentApkUrl: CANONICAL_ANDROID_AGENT_APK_URL,
  androidAgentComponentName: DEFAULT_ANDROID_AGENT_COMPONENT_NAME,
  androidAgentSignatureChecksum: "",
  frpAccountIds: [] as string[],
};

router.get("/settings", async (_req, res): Promise<void> => {
  const [row] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, settingsId))
    .limit(1);
  const storedSettings = row?.settings ?? {};
  const parsed = GetWorkspaceSettingsResponse.parse({
    ...defaultSettings,
    ...storedSettings,
    businessName: normalizeShopName(storedSettings.businessName),
  });
  res.json(parsed);
});

router.patch("/settings/android-agent", async (req, res): Promise<void> => {
  const body = UpdateAndroidAgentSettingsBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const androidAgentSettings = {
    androidAgentApkUrl: body.data.androidAgentApkUrl.trim(),
    androidAgentComponentName: body.data.androidAgentComponentName.trim(),
    androidAgentSignatureChecksum:
      body.data.androidAgentSignatureChecksum.trim(),
    frpAccountIds: [...new Set(body.data.frpAccountIds)],
  };
  const validationError = validateAndroidAgentQrSettings({
    apkUrl: androidAgentSettings.androidAgentApkUrl,
    componentName: androidAgentSettings.androidAgentComponentName,
    signatureChecksum: androidAgentSettings.androidAgentSignatureChecksum,
  });
  if (validationError) {
    res.status(400).json({ error: validationError });
    return;
  }
  const [existing] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, settingsId))
    .limit(1);
  const merged = {
    ...defaultSettings,
    ...(existing?.settings ?? {}),
    ...androidAgentSettings,
  };
  const [row] = await db
    .insert(workspaceSettingsTable)
    .values({ id: settingsId, settings: merged })
    .onConflictDoUpdate({
      target: workspaceSettingsTable.id,
      set: { settings: merged, updatedAt: new Date() },
    })
    .returning({ settings: workspaceSettingsTable.settings });
  const response = UpdateAndroidAgentSettingsResponse.parse(row.settings);
  req.log.info({ settingsId }, "Android agent provisioning settings updated");
  res.json(response);
});

router.patch("/settings", async (req, res): Promise<void> => {
  const body = UpdateWorkspaceSettingsBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const [existing] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, settingsId))
    .limit(1);
  if (body.data.emailOtpEnabled) {
    const wasEnabled = existing?.settings.emailOtpEnabled === true;
    if (!wasEnabled && !getEmailDeliveryStatus().configured) {
      res.status(503).json({
        error:
          "Email OTP requires RESEND_API_KEY and a verified RESEND_FROM_EMAIL.",
      });
      return;
    }
  }
  const normalized = {
    ...body.data,
    ...(typeof existing?.settings.androidAgentReleaseId === "string"
      ? { androidAgentReleaseId: existing.settings.androidAgentReleaseId }
      : {}),
    businessName: body.data.businessName.trim(),
    ownerName: body.data.ownerName.trim(),
    phone: body.data.phone.trim(),
    email: body.data.email.trim(),
    city: body.data.city.trim(),
    address: body.data.address.trim(),
    timezone: body.data.timezone.trim(),
    receiptTitle: body.data.receiptTitle.trim(),
    receiptPhone: body.data.receiptPhone.trim(),
    receiptFooter: body.data.receiptFooter.trim(),
    androidAgentApkUrl: body.data.androidAgentApkUrl.trim(),
    androidAgentComponentName: body.data.androidAgentComponentName.trim(),
    androidAgentSignatureChecksum:
      body.data.androidAgentSignatureChecksum.trim(),
    frpAccountIds: [...new Set(body.data.frpAccountIds)],
  };
  const androidSettingsError = validateAndroidAgentQrSettings({
    apkUrl: normalized.androidAgentApkUrl,
    componentName: normalized.androidAgentComponentName,
    signatureChecksum: normalized.androidAgentSignatureChecksum,
  });
  if (androidSettingsError) {
    res.status(400).json({ error: androidSettingsError });
    return;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: normalized.timezone }).format();
  } catch {
    res.status(400).json({ error: "Enter a valid time zone such as Asia/Karachi." });
    return;
  }
  const [row] = await db
    .insert(workspaceSettingsTable)
    .values({ id: settingsId, settings: normalized })
    .onConflictDoUpdate({
      target: workspaceSettingsTable.id,
      set: { settings: normalized, updatedAt: new Date() },
    })
    .returning({ settings: workspaceSettingsTable.settings });
  const response = UpdateWorkspaceSettingsResponse.parse(row.settings);
  req.log.info({ settingsId }, "Workspace settings updated");
  res.json(response);
});

export default router;
