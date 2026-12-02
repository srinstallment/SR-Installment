import { Router, type IRouter, type Request, type RequestHandler } from "express";
import { and, asc, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import {
  AgentCheckInBody,
  AgentCheckInResponse,
  EnrollAgentBody,
  EnrollAgentResponse,
  ConfirmOfflineReleaseBody,
  ConfirmOfflineReleaseResponse,
  ReportAgentCommandResultBody,
  ReportAgentCommandResultParams,
  ReportAgentCommandResultResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  customersTable,
  db,
  deviceCommandsTable,
  devicesTable,
  installmentsTable,
  type DeviceStatus,
  workspaceSettingsTable,
} from "@workspace/db";
import { applyDueState } from "../lib/deviceEnforcement";
import {
  createOpaqueToken,
  getTodayCalendarDate,
  hashToken,
  isDerivedEnrollmentToken,
} from "../lib/security";
import { sendIfConfigured } from "../lib/emailDelivery";
import { getAdminNotificationEmail } from "../lib/adminSession";
import { getShopDisplayName } from "../lib/brand";
import { toDeviceView } from "../lib/deviceViews";
import {
  createOfflinePinSeed,
  decryptOfflinePinSeed,
} from "../lib/offlinePin";
import {
  ensureOfflineReleaseCredential,
  verifyOfflineReleasePassword,
} from "../lib/offlineReleasePassword";
import { shopPaymentSettingsTable } from "@workspace/db";

const router: IRouter = Router();
const LOCATION_CONSENT_VERSION = "lockguard-location-v1";
const MAX_LOCATION_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_LOCATION_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_OFFLINE_HOURS = 168;

async function getOfflineEnforcementSchedule(
  deviceId: string,
  graceDays: number,
): Promise<{ nextDueAt: string | null; gracePeriodHours: number; maxOfflineHours: number }> {
  const [nextUnpaidInstallment] = await db
    .select({ dueDate: installmentsTable.dueDate })
    .from(installmentsTable)
    .where(
      and(
        eq(installmentsTable.deviceId, deviceId),
        sql`${installmentsTable.paidAmount} + 0.005 < ${installmentsTable.amount}`,
      ),
    )
    .orderBy(asc(installmentsTable.dueDate), asc(installmentsTable.installmentNumber))
    .limit(1);

  return {
    // A due date is a calendar day; using its UTC end preserves the existing
    // inclusive grace-day behavior while allowing the agent to compare hours.
    nextDueAt: nextUnpaidInstallment
      ? `${nextUnpaidInstallment.dueDate}T23:59:59.999Z`
      : null,
    gracePeriodHours: Math.max(0, Math.trunc(graceDays)) * 24,
    maxOfflineHours: MAX_OFFLINE_HOURS,
  };
}

function getSiteUrl(req: Request): string {
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.get("host");
  const forwardedProtocol = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProtocol || req.protocol;
  if (host) return `${protocol}://${host}`;
  return process.env.PUBLIC_APP_URL?.replace(/\/+$/, "") ?? "";
}

async function getConfiguredFrpAccountIds(): Promise<string[]> {
  const [workspace] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, 1))
    .limit(1);
  const configured = workspace?.settings.frpAccountIds;
  if (!Array.isArray(configured)) return [];
  return [
    ...new Set(
      configured.filter(
        (accountId): accountId is string =>
          typeof accountId === "string" && /^[0-9]{21}$/.test(accountId),
      ),
    ),
  ];
}

function firstString(
  source: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (
      key.toLowerCase().includes("imei") &&
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0
    ) {
      return String(value);
    }
  }
  return undefined;
}

const enrollmentRequestFieldNames = new Set([
  "enrollmentToken",
  "enrollment_token",
  "deviceToken",
  "device_token",
  "token",
  "imei",
  "IMEI",
  "deviceImei",
  "device_imei",
  "model",
  "deviceModel",
  "device_model",
  "appVersion",
  "app_version",
  "consentVersion",
  "consent_version",
]);

function getEnrollmentRequestFieldNames(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value).filter((key) => enrollmentRequestFieldNames.has(key));
}

function normalizeEnrollmentBody(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const source = value as Record<string, unknown>;
  return {
    ...source,
    enrollmentToken: firstString(source, [
      "enrollmentToken",
      "enrollment_token",
      "deviceToken",
      "device_token",
      "token",
    ]),
    imei: firstString(source, ["imei", "IMEI", "deviceImei", "device_imei"]),
    model:
      firstString(source, ["model", "deviceModel", "device_model"]) ??
      "Android device",
    appVersion:
      firstString(source, ["appVersion", "app_version"]) ?? "unknown",
    consentVersion: firstString(source, [
      "consentVersion",
      "consent_version",
    ]),
  };
}

const requireDeviceToken: RequestHandler = async (req, res, next) => {
  const token = req
    .get("authorization")
    ?.match(/^Bearer\s+(.+)$/i)?.[1]
    ?.trim();
  if (!token) {
    res.status(401).json({ error: "Device authorization is required." });
    return;
  }
  const [device] = await db
    .select({ id: devicesTable.id, status: devicesTable.status })
    .from(devicesTable)
    .where(eq(devicesTable.agentTokenHash, hashToken(token)))
    .limit(1);
  if (!device || device.status === "Released") {
    res.status(401).json({ error: "Device credential is invalid or released." });
    return;
  }
  req.agentDeviceId = device.id;
  next();
};

router.post(["/agent/enroll", "/device/enroll"], async (req, res): Promise<void> => {
  const requestFields = getEnrollmentRequestFieldNames(req.body);
  const body = EnrollAgentBody.safeParse(normalizeEnrollmentBody(req.body));
  if (!body.success) {
    req.log.warn(
      { requestFields },
      "Agent enrollment request did not match the expected body fields",
    );
    res.status(400).json({ error: body.error.message });
    return;
  }
  const imei = body.data.imei.replace(/[\s-]/g, "");
  if (!/^[0-9]{8,32}$/.test(imei)) {
    res.status(400).json({ error: "The submitted IMEI must contain 8–32 digits." });
    return;
  }
  const enrollmentTokenHash = hashToken(body.data.enrollmentToken);
  const enrollmentTokenCondition = or(
    eq(devicesTable.enrollmentTokenHash, enrollmentTokenHash),
    // Compatibility for legacy records that may have saved the token directly
    // in the hash column. New tokens are never stored in plaintext.
    eq(devicesTable.enrollmentTokenHash, body.data.enrollmentToken),
  );
  let device:
    | {
        id: string;
        customerId: string;
        model: string;
        imei: string;
        graceDays: number;
        enrollmentTokenHash: string | null;
        enrollmentTokenGeneration: number;
        enrollmentExpiresAt: Date | null;
        agentEnrolled: boolean;
        status: DeviceStatus;
        offlinePinSeedEncrypted: string | null;
      }
    | undefined;
  try {
    [device] = await db
      .select({
        id: devicesTable.id,
        customerId: devicesTable.customerId,
        model: devicesTable.model,
        imei: devicesTable.imei,
        graceDays: devicesTable.graceDays,
        enrollmentTokenHash: devicesTable.enrollmentTokenHash,
        enrollmentTokenGeneration: devicesTable.enrollmentTokenGeneration,
        enrollmentExpiresAt: devicesTable.enrollmentExpiresAt,
        agentEnrolled: devicesTable.agentEnrolled,
        status: devicesTable.status,
        offlinePinSeedEncrypted: devicesTable.offlinePinSeedEncrypted,
      })
      .from(devicesTable)
      .where(enrollmentTokenCondition)
      .limit(1);
  } catch (error) {
    const databaseErrorCode = (error as { code?: string }).code ?? "unknown";
    req.log.error(
      { databaseErrorCode },
      "Agent enrollment token lookup failed",
    );
    res.status(503).json({
      error: "Enrollment verification is temporarily unavailable.",
    });
    return;
  }
  let recoveredStoredHashMismatch = false;
  if (!device) {
    try {
      const pendingDevices = await db
        .select({
          id: devicesTable.id,
          customerId: devicesTable.customerId,
          model: devicesTable.model,
          imei: devicesTable.imei,
          graceDays: devicesTable.graceDays,
          enrollmentTokenHash: devicesTable.enrollmentTokenHash,
          enrollmentTokenGeneration: devicesTable.enrollmentTokenGeneration,
          enrollmentExpiresAt: devicesTable.enrollmentExpiresAt,
          agentEnrolled: devicesTable.agentEnrolled,
          status: devicesTable.status,
          offlinePinSeedEncrypted: devicesTable.offlinePinSeedEncrypted,
        })
        .from(devicesTable)
        .where(
          and(
            eq(devicesTable.agentEnrolled, false),
            ne(devicesTable.status, "Active"),
            ne(devicesTable.status, "Released"),
          ),
        );
      device = pendingDevices.find((candidate) =>
        isDerivedEnrollmentToken(
          body.data.enrollmentToken,
          candidate.id,
          candidate.enrollmentExpiresAt,
          candidate.enrollmentTokenGeneration,
        ),
      );
      recoveredStoredHashMismatch = Boolean(device);
    } catch (error) {
      req.log.error(
        { databaseErrorCode: (error as { code?: string }).code ?? "unknown" },
        "Agent enrollment fallback verification failed",
      );
      res.status(503).json({
        error: "Enrollment verification is temporarily unavailable.",
      });
      return;
    }
  }
  if (!device) {
    req.log.warn(
      { requestFields, tokenMatched: false },
      "Agent enrollment token did not match a device record",
    );
    res.status(401).json({
      error:
        "This device token is invalid, already used, or not assigned to an unenrolled device.",
    });
    return;
  }
  if (
    device.agentEnrolled ||
    device.status === "Active" ||
    device.status === "Released"
  ) {
    req.log.warn(
      { deviceId: device.id, requestFields, rejection: "already_used" },
      "Agent enrollment token was already used",
    );
    res.status(401).json({
      error:
        device.status === "Released"
          ? "This device has already been released and cannot be enrolled."
          : "This device is already enrolled. Use Check In instead of enrolling it again.",
    });
    return;
  }
  const normalizedAssignedImei = device.imei.replace(/[\s-]/g, "");
  if (normalizedAssignedImei !== imei) {
    res.status(401).json({
      error:
        "This phone's IMEI does not match the IMEI saved for this device in Admin.",
    });
    return;
  }
  if (recoveredStoredHashMismatch) {
    req.log.warn(
      { deviceId: device.id, storedTokenHashMismatch: true },
      "Agent enrollment verified against the permanent device token",
    );
  }

  const offlineReleaseCredential = await ensureOfflineReleaseCredential(device.id);
  const deviceToken = createOpaqueToken();
  const offlineSeed = device.offlinePinSeedEncrypted
    ? {
        seed: decryptOfflinePinSeed(device.offlinePinSeedEncrypted),
        encrypted: device.offlinePinSeedEncrypted,
      }
    : createOfflinePinSeed();
  let enrolledDeviceId: string | undefined;
  try {
    const [updated] = await db
      .update(devicesTable)
      .set({
        agentEnrolled: true,
        isReprovisioning: false,
        agentTokenHash: hashToken(deviceToken),
        offlinePinSeedEncrypted: offlineSeed.encrypted,
        enrollmentTokenHash: null,
        enrollmentExpiresAt: null,
        lastSeenAt: new Date(),
        status: "Active",
      })
      .where(
        and(
          eq(devicesTable.id, device.id),
          eq(
            devicesTable.enrollmentTokenGeneration,
            device.enrollmentTokenGeneration,
          ),
          device.enrollmentTokenHash
            ? eq(devicesTable.enrollmentTokenHash, device.enrollmentTokenHash)
            : isNull(devicesTable.enrollmentTokenHash),
          eq(devicesTable.agentEnrolled, false),
          ne(devicesTable.status, "Active"),
          ne(devicesTable.status, "Released"),
        ),
      )
      .returning({ id: devicesTable.id });
    enrolledDeviceId = updated?.id;
  } catch (error) {
    const databaseError = error as { code?: string };
    req.log.error(
      { deviceId: device.id, databaseErrorCode: databaseError.code ?? "unknown" },
      "Agent enrollment update failed",
    );
    res.status(503).json({
      error: "Enrollment could not be completed. Please retry shortly.",
    });
    return;
  }
  if (!enrolledDeviceId) {
    res.status(401).json({
      error: "This device token has already been used or the device is no longer eligible for enrollment.",
    });
    return;
  }
  await db.insert(activityTable).values({
    eventType: "agent.enrolled",
    message: `Device Owner agent enrolled for ${device.model}.`,
    customerId: device.customerId,
    deviceId: device.id,
  });
  await db.insert(activityTable).values({
    eventType: "agent.customer_consent_recorded",
    message: `Customer accepted LockGuard device-management consent (${body.data.consentVersion}); recorded by the server during enrollment.`,
    customerId: device.customerId,
    deviceId: device.id,
  });
  await applyDueState(device.id);
  const enforcementSchedule = await getOfflineEnforcementSchedule(
    device.id,
    device.graceDays,
  );
  const frpAccountIds = await getConfiguredFrpAccountIds();
  req.log.info(
    { deviceId: device.id, appVersion: body.data.appVersion },
    "Device agent enrolled",
  );
  res.set("Cache-Control", "no-store, private");
  res.set("Pragma", "no-cache");
  const serverTimestamp = Date.now();
  res.json(
    EnrollAgentResponse.parse({
      deviceId: device.id,
      deviceToken,
      offlinePinSeed: offlineSeed.seed.toString("base64url"),
      offlineReleasePassword: offlineReleaseCredential.password,
      offlineReleasePasswordHash: offlineReleaseCredential.hash,
      frpAccountIds,
      ...enforcementSchedule,
      serverTimestamp,
      serverEndpoint: `${getSiteUrl(req)}/api/agent/check-in`,
    }),
  );
});

router.post(
  ["/agent/check-in", "/device/check-in"],
  requireDeviceToken,
  async (req, res): Promise<void> => {
    const body = AgentCheckInBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const deviceId = req.agentDeviceId;
    if (!deviceId) {
      res.status(401).json({ error: "Device authorization is required." });
      return;
    }

    await db
      .update(devicesTable)
      .set({ lastSeenAt: new Date() })
      .where(eq(devicesTable.id, deviceId));
    await applyDueState(deviceId);

    const [row] = await db
      .select({
        id: devicesTable.id,
        customerId: devicesTable.customerId,
        customerName: customersTable.name,
        customerPhone: customersTable.phone,
        model: devicesTable.model,
        imei: devicesTable.imei,
        serialNumber: devicesTable.serialNumber,
        principal: devicesTable.principal,
        profitPercent: devicesTable.profitPercent,
        planNotes: devicesTable.planNotes,
        installmentCount: devicesTable.installmentCount,
        startDate: devicesTable.startDate,
        nextDueDate: devicesTable.nextDueDate,
        graceDays: devicesTable.graceDays,
        status: devicesTable.status,
        offlinePinSeedEncrypted: devicesTable.offlinePinSeedEncrypted,
        agentEnrolled: devicesTable.agentEnrolled,
        lastSeenAt: devicesTable.lastSeenAt,
        locationSharingEnabled: devicesTable.locationSharingEnabled,
        locationConsentAt: devicesTable.locationConsentAt,
        lastLatitude: devicesTable.lastLatitude,
        lastLongitude: devicesTable.lastLongitude,
        lastLocationAccuracy: devicesTable.lastLocationAccuracy,
        lastLocationAt: devicesTable.lastLocationAt,
        createdAt: devicesTable.createdAt,
      })
      .from(devicesTable)
      .innerJoin(customersTable, eq(devicesTable.customerId, customersTable.id))
      .where(eq(devicesTable.id, deviceId))
      .limit(1);
    if (!row) {
      res.status(404).json({ error: "Enrolled device could not be loaded." });
      return;
    }
    const enforcementSchedule = await getOfflineEnforcementSchedule(
      deviceId,
      row.graceDays,
    );
    const locationStatusAllowed =
      row.agentEnrolled &&
      ["Active", "Grace Period", "Locked", "Lock Queued", "Unlock Queued"].includes(
        row.status,
      );
    const releaseInProgress =
      row.status === "Release Queued" || row.status === "Released";
    const locationSharingRequired =
      enforcementSchedule.nextDueAt !== null &&
      locationStatusAllowed &&
      !releaseInProgress;
    const requestedLocationSharing = body.data.locationSharingEnabled;
    if (releaseInProgress || !locationStatusAllowed) {
      const disabledLocationState = {
        locationSharingEnabled: false,
        lastLatitude: null,
        lastLongitude: null,
        lastLocationAccuracy: null,
        lastLocationAt: null,
      };
      await db
        .update(devicesTable)
        .set(disabledLocationState)
        .where(eq(devicesTable.id, deviceId));
      Object.assign(row, disabledLocationState);
    } else if (locationSharingRequired) {
      const requiredLocationState = {
        locationSharingEnabled: true,
      };
      await db
        .update(devicesTable)
        .set(requiredLocationState)
        .where(eq(devicesTable.id, deviceId));
      Object.assign(row, requiredLocationState);
      const coordinatesPresent =
        body.data.latitude !== undefined &&
        body.data.longitude !== undefined &&
        body.data.accuracy !== undefined &&
        body.data.capturedAt !== undefined;
      const capturedAt = coordinatesPresent ? body.data.capturedAt! : null;
      const now = new Date();
      const captureTimeIsRecent =
        capturedAt !== null &&
        capturedAt.getTime() >= now.getTime() - MAX_LOCATION_AGE_MS &&
        capturedAt.getTime() <= now.getTime() + MAX_LOCATION_FUTURE_SKEW_MS;
      if (captureTimeIsRecent) {
        const locationUpdate = {
          ...requiredLocationState,
          lastLatitude: body.data.latitude!,
          lastLongitude: body.data.longitude!,
          lastLocationAccuracy: body.data.accuracy!,
          lastLocationAt: capturedAt,
        };
        await db
          .update(devicesTable)
          .set(locationUpdate)
          .where(eq(devicesTable.id, deviceId));
        Object.assign(row, locationUpdate);
      }
    } else if (
      requestedLocationSharing === false ||
      (requestedLocationSharing === true &&
        body.data.locationConsentVersion !== LOCATION_CONSENT_VERSION)
    ) {
      const disabledLocationState = {
        locationSharingEnabled: false,
        lastLatitude: null,
        lastLongitude: null,
        lastLocationAccuracy: null,
        lastLocationAt: null,
      };
      await db
        .update(devicesTable)
        .set(disabledLocationState)
        .where(eq(devicesTable.id, deviceId));
      Object.assign(row, disabledLocationState);
    } else if (
      requestedLocationSharing === true &&
      body.data.locationConsentVersion === LOCATION_CONSENT_VERSION &&
      locationStatusAllowed
    ) {
      const now = new Date();
      const enabledLocationState = {
        locationSharingEnabled: true,
        locationConsentAt: row.locationConsentAt ?? now,
      };
      const coordinatesPresent =
        body.data.latitude !== undefined &&
        body.data.longitude !== undefined &&
        body.data.accuracy !== undefined &&
        body.data.capturedAt !== undefined;
      const capturedAt = coordinatesPresent
        ? body.data.capturedAt!
        : null;
      const captureTimeIsRecent =
        capturedAt !== null &&
        capturedAt.getTime() >= now.getTime() - MAX_LOCATION_AGE_MS &&
        capturedAt.getTime() <= now.getTime() + MAX_LOCATION_FUTURE_SKEW_MS;
      const locationUpdate = captureTimeIsRecent
        ? {
            ...enabledLocationState,
            lastLatitude: body.data.latitude!,
            lastLongitude: body.data.longitude!,
            lastLocationAccuracy: body.data.accuracy!,
            lastLocationAt: capturedAt,
          }
        : enabledLocationState;
      await db
        .update(devicesTable)
        .set(locationUpdate)
        .where(eq(devicesTable.id, deviceId));
      Object.assign(row, locationUpdate);
    }
    const offlineReleaseCredential = await ensureOfflineReleaseCredential(deviceId);
    let offlinePinSeed: Buffer;
    if (row.offlinePinSeedEncrypted) {
      offlinePinSeed = decryptOfflinePinSeed(row.offlinePinSeedEncrypted);
    } else {
      const createdSeed = createOfflinePinSeed();
      const [savedSeed] = await db
        .update(devicesTable)
        .set({ offlinePinSeedEncrypted: createdSeed.encrypted })
        .where(
          and(
            eq(devicesTable.id, deviceId),
            isNull(devicesTable.offlinePinSeedEncrypted),
          ),
        )
        .returning({ encrypted: devicesTable.offlinePinSeedEncrypted });
      if (savedSeed?.encrypted) {
        offlinePinSeed = createdSeed.seed;
      } else {
        const [currentSeed] = await db
          .select({ encrypted: devicesTable.offlinePinSeedEncrypted })
          .from(devicesTable)
          .where(eq(devicesTable.id, deviceId))
          .limit(1);
        if (!currentSeed?.encrypted) {
          res.status(503).json({ error: "Device recovery credential could not be provisioned." });
          return;
        }
        offlinePinSeed = decryptOfflinePinSeed(currentSeed.encrypted);
      }
    }
    const [paymentSettings] = await db
      .select()
      .from(shopPaymentSettingsTable)
      .where(eq(shopPaymentSettingsTable.id, 1))
      .limit(1);
    const [workspaceSettings] = await db
      .select({ settings: workspaceSettingsTable.settings })
      .from(workspaceSettingsTable)
      .where(eq(workspaceSettingsTable.id, 1))
      .limit(1);
    const workspacePhone =
      typeof workspaceSettings?.settings.phone === "string"
        ? workspaceSettings.settings.phone.trim()
        : "";
    const workspaceBusinessName =
      typeof workspaceSettings?.settings.businessName === "string"
        ? workspaceSettings.settings.businessName.trim()
        : "";
    const frpAccountIds = await getConfiguredFrpAccountIds();
    const shopPaymentDetails = {
      shopName: paymentSettings?.shopName.trim() || workspaceBusinessName,
      supportPhone: paymentSettings?.supportPhone.trim() || workspacePhone,
      easypaisaAccountName: paymentSettings?.easypaisaAccountName ?? "",
      easypaisaNumber: paymentSettings?.easypaisaNumber ?? "",
      jazzcashAccountName: paymentSettings?.jazzcashAccountName ?? "",
      jazzcashNumber: paymentSettings?.jazzcashNumber ?? "",
      bankDetails: paymentSettings?.bankDetails ?? "",
      paymentInstructions: paymentSettings?.paymentInstructions ?? "",
    };
    const commands = await db
      .select({
        id: deviceCommandsTable.id,
        action: deviceCommandsTable.action,
        message: deviceCommandsTable.message,
        createdAt: deviceCommandsTable.createdAt,
      })
      .from(deviceCommandsTable)
      .where(
        and(
          eq(deviceCommandsTable.deviceId, deviceId),
          eq(deviceCommandsTable.status, "queued"),
        ),
      );
    commands.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const [graceUnlock] = await db
      .select({ message: deviceCommandsTable.message })
      .from(deviceCommandsTable)
      .where(
        and(
          eq(deviceCommandsTable.deviceId, deviceId),
          eq(deviceCommandsTable.action, "grace_unlock"),
          or(
            eq(deviceCommandsTable.status, "queued"),
            eq(deviceCommandsTable.status, "applied"),
          ),
        ),
      )
      .orderBy(desc(deviceCommandsTable.createdAt))
      .limit(1);
    const parsedGraceUnlockUntil = graceUnlock?.message
      ? new Date(graceUnlock.message)
      : null;
    const graceUnlockUntil =
      parsedGraceUnlockUntil &&
      Number.isFinite(parsedGraceUnlockUntil.getTime()) &&
      parsedGraceUnlockUntil.getTime() > Date.now()
        ? parsedGraceUnlockUntil
        : null;
    res.set("Cache-Control", "no-store, private");
    res.set("Pragma", "no-cache");
    const serverTime = new Date();
    res.json(
      AgentCheckInResponse.parse({
        device: toDeviceView(row),
        locationSharingRequired,
        shopPaymentDetails,
        offlineReleasePassword: offlineReleaseCredential.password,
        offlineReleasePasswordHash: offlineReleaseCredential.hash,
        frpAccountIds,
        ...enforcementSchedule,
        graceUnlockUntil,
        offlinePinSeed: body.data.offlinePinSeedReady
          ? null
          : offlinePinSeed.toString("base64url"),
        pendingCommands: commands,
        serverTime,
        serverTimestamp: serverTime.getTime(),
      }),
    );
  },
);

router.post(
  "/agent/offline-release",
  requireDeviceToken,
  async (req, res): Promise<void> => {
    res.set("Cache-Control", "no-store, private");
    res.set("Pragma", "no-cache");
    const body = ConfirmOfflineReleaseBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const deviceId = req.agentDeviceId;
    if (!deviceId) {
      res.status(401).json({ error: "Device authorization is required." });
      return;
    }
    const [device] = await db
      .select({
        id: devicesTable.id,
        customerId: devicesTable.customerId,
        model: devicesTable.model,
        offlineReleasePasswordHash: devicesTable.offlineReleasePasswordHash,
      })
      .from(devicesTable)
      .where(eq(devicesTable.id, deviceId))
      .limit(1);
    if (!device) {
      res.status(404).json({ error: "Device not found." });
      return;
    }
    if (
      !verifyOfflineReleasePassword(
        body.data.offlineReleasePassword,
        device.offlineReleasePasswordHash,
      )
    ) {
      res.status(403).json({ error: "Offline release password is incorrect." });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(devicesTable)
        .set({
          status: "Released",
          agentEnrolled: false,
          agentTokenHash: null,
          lockMessage: null,
          locationSharingEnabled: false,
          lastLatitude: null,
          lastLongitude: null,
          lastLocationAccuracy: null,
          lastLocationAt: null,
        })
        .where(eq(devicesTable.id, device.id));
      await tx.insert(activityTable).values({
        eventType: "device.offline_release_confirmed",
        message: `The device agent confirmed permanent offline-password release for ${device.model}.`,
        customerId: device.customerId,
        deviceId: device.id,
      });
    });

    req.log.info({ deviceId: device.id }, "Offline device release confirmed");
    res.json(ConfirmOfflineReleaseResponse.parse({ released: true }));
  },
);

router.post(
  "/agent/commands/:commandId/result",
  requireDeviceToken,
  async (req, res): Promise<void> => {
    const params = ReportAgentCommandResultParams.safeParse(req.params);
    const body = ReportAgentCommandResultBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({
        error: params.error?.message ?? body.error?.message ?? "Invalid request.",
      });
      return;
    }
    const deviceId = req.agentDeviceId;
    if (!deviceId) {
      res.status(401).json({ error: "Device authorization is required." });
      return;
    }
    const [command] = await db
      .select()
      .from(deviceCommandsTable)
      .where(
        and(
          eq(deviceCommandsTable.id, params.data.commandId),
          eq(deviceCommandsTable.deviceId, deviceId),
        ),
      )
      .limit(1);
    if (!command) {
      res.status(404).json({ error: "Device command not found." });
      return;
    }
    if (command.status !== "queued") {
      res.status(409).json({ error: "Device command has already been completed." });
      return;
    }

    const applied = body.data.result === "applied";
    const actionStatus: Record<string, DeviceStatus> = {
      lock: "Locked",
      unlock: "Active",
      grace_unlock: "Active",
      release: "Released",
      siren: (command.previousDeviceStatus ?? "Active") as DeviceStatus,
    };
    const result = await db.transaction(async (tx) => {
      const [deviceState] = await tx
        .select({ status: devicesTable.status })
        .from(devicesTable)
        .where(eq(devicesTable.id, deviceId))
        .for("update")
        .limit(1);
      if (!deviceState) {
        return { ok: false as const, error: "Device not found." };
      }
      const [currentCommand] = await tx
        .select()
        .from(deviceCommandsTable)
        .where(eq(deviceCommandsTable.id, command.id))
        .for("update")
        .limit(1);
      if (!currentCommand || currentCommand.status !== "queued") {
        return {
          ok: false as const,
          error: "Device command has already been completed.",
        };
      }
      if (deviceState.status === "Released") {
        await tx
          .update(deviceCommandsTable)
          .set({
            status: "failed",
            resultDetails: "Ignored because the device was already released.",
          })
          .where(
            and(
              eq(deviceCommandsTable.id, currentCommand.id),
              eq(deviceCommandsTable.status, "queued"),
            ),
          );
        return {
          ok: false as const,
          error: "Device command has already been completed.",
        };
      }
      const releaseFinalized = applied && currentCommand.action === "release";
      await tx
        .update(deviceCommandsTable)
        .set({
          status: applied ? "applied" : "failed",
          appliedAt: applied ? new Date() : null,
          resultDetails: body.data.details ?? null,
        })
        .where(eq(deviceCommandsTable.id, command.id));
      if (releaseFinalized) {
        await tx
          .update(deviceCommandsTable)
          .set({
            status: "failed",
            resultDetails: "Cancelled because the phone release was confirmed.",
          })
          .where(
            and(
              eq(deviceCommandsTable.deviceId, deviceId),
              eq(deviceCommandsTable.status, "queued"),
              ne(deviceCommandsTable.id, currentCommand.id),
            ),
          );
      }
      const restoredStatus = (command.previousDeviceStatus ??
        (command.action === "unlock" ? "Locked" : "Grace Period")) as DeviceStatus;
      const [nextCommand] = releaseFinalized
        ? []
        : await tx
            .select({ action: deviceCommandsTable.action })
            .from(deviceCommandsTable)
            .where(
              and(
                eq(deviceCommandsTable.deviceId, deviceId),
                eq(deviceCommandsTable.status, "queued"),
              ),
            )
            .orderBy(asc(deviceCommandsTable.createdAt))
            .limit(1);
      const queuedStatus: Record<string, DeviceStatus> = {
        lock: "Lock Queued",
        unlock: "Unlock Queued",
        grace_unlock: "Unlock Queued",
        release: "Release Queued",
      };
      await tx
        .update(devicesTable)
        .set({
          status: releaseFinalized
            ? "Released"
            : nextCommand
              ? queuedStatus[nextCommand.action]
              : applied
                ? actionStatus[command.action]
                : restoredStatus,
          ...(releaseFinalized
            ? {
                agentEnrolled: false,
                agentTokenHash: null,
                lockMessage: null,
                locationSharingEnabled: false,
                lastLatitude: null,
                lastLongitude: null,
                lastLocationAccuracy: null,
                lastLocationAt: null,
              }
            : {}),
        })
        .where(eq(devicesTable.id, deviceId));
      const [current] = await tx
        .select({
          id: devicesTable.id,
          customerId: devicesTable.customerId,
          customerName: customersTable.name,
          customerPhone: customersTable.phone,
          customerEmail: customersTable.email,
          model: devicesTable.model,
          imei: devicesTable.imei,
          serialNumber: devicesTable.serialNumber,
          principal: devicesTable.principal,
          profitPercent: devicesTable.profitPercent,
          planNotes: devicesTable.planNotes,
          installmentCount: devicesTable.installmentCount,
          startDate: devicesTable.startDate,
          nextDueDate: devicesTable.nextDueDate,
          graceDays: devicesTable.graceDays,
          status: devicesTable.status,
          agentEnrolled: devicesTable.agentEnrolled,
          lastSeenAt: devicesTable.lastSeenAt,
          locationSharingEnabled: devicesTable.locationSharingEnabled,
          locationConsentAt: devicesTable.locationConsentAt,
          lastLatitude: devicesTable.lastLatitude,
          lastLongitude: devicesTable.lastLongitude,
          lastLocationAccuracy: devicesTable.lastLocationAccuracy,
          lastLocationAt: devicesTable.lastLocationAt,
          createdAt: devicesTable.createdAt,
        })
        .from(devicesTable)
        .innerJoin(customersTable, eq(devicesTable.customerId, customersTable.id))
        .where(eq(devicesTable.id, deviceId))
        .limit(1);
      await tx.insert(activityTable).values({
        eventType: `device.${currentCommand.action}_${applied ? "confirmed" : "failed"}`,
        message: applied
          ? `The enrolled agent confirmed ${currentCommand.action} for ${current.model}.`
          : `The enrolled agent could not apply ${currentCommand.action} for ${current.model}.`,
        customerId: current.customerId,
        deviceId,
      });
      return {
        ok: true as const,
        current,
        nextAction: nextCommand?.action ?? null,
      };
    });

    if (!result.ok) {
      res.status(409).json({ error: result.error });
      return;
    }
    const updatedDevice = result.current;
    const view = toDeviceView(updatedDevice);
    if (
      applied &&
      command.action === "lock" &&
      result.nextAction !== "unlock" &&
      result.nextAction !== "release"
    ) {
      await sendIfConfigured(
        "customer_phone_locked",
        updatedDevice.customerEmail,
        {
          customer_name: updatedDevice.customerName,
          device_model: updatedDevice.model,
          lock_reason:
            command.message ?? "An installment is overdue after its grace period.",
          shop_phone: process.env.SHOP_PHONE ?? "",
        },
      );
      const adminEmail = getAdminNotificationEmail();
      if (adminEmail) {
        await sendIfConfigured("admin_overdue_device", adminEmail, {
          customer_name: updatedDevice.customerName,
          customer_phone: updatedDevice.customerPhone,
          device_model: updatedDevice.model,
          imei: updatedDevice.imei,
        });
      }
    }
    if (applied && command.action === "release") {
    const releasedAt = getTodayCalendarDate();
      await sendIfConfigured(
        "customer_phone_released",
        updatedDevice.customerEmail,
        {
          customer_name: updatedDevice.customerName,
          device_model: updatedDevice.model,
          release_date: releasedAt,
          shop_name: getShopDisplayName(),
          shop_email: process.env.SHOP_EMAIL ?? "",
        },
      );
      const adminEmail = getAdminNotificationEmail();
      if (adminEmail) {
        await sendIfConfigured("admin_phone_released", adminEmail, {
          customer_name: updatedDevice.customerName,
          device_model: updatedDevice.model,
          release_date: releasedAt,
        });
      }
    }
    req.log.info(
      { commandId: command.id, action: command.action, applied },
      "Agent reported a device command result",
    );
    res.json(ReportAgentCommandResultResponse.parse(view));
  },
);

export default router;
