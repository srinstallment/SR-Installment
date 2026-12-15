import { randomUUID } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  and,
  asc,
  eq,
  exists,
  ilike,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import {
  CreateDeviceBody,
  CreateDeviceResponse,
  GenerateDeviceSetupQrParams,
  GenerateDeviceSetupQrResponse,
  ListDevicesQueryParams,
  ListDevicesResponse,
  QueueDeviceActionBody,
  QueueDeviceActionParams,
  QueueDeviceActionResponse,
  UpdateDeviceScheduleBody,
  UpdateDeviceScheduleParams,
  UpdateDeviceScheduleResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  customersTable,
  db,
  deviceCommandsTable,
  devicesTable,
  installmentsTable,
  otherItemPlansTable,
  paymentsTable,
  workspaceSettingsTable,
} from "@workspace/db";
import {
  addMonths,
  createEnrollmentToken,
  createOpaqueToken,
  hashToken,
  splitMoney,
} from "../lib/security";
import { toDeviceView } from "../lib/deviceViews";
import { calculateFinancedAmounts, cleanPlanName, normalizePlanCnic } from "../lib/finance";
import { getOfflineAlertLevel } from "../lib/offlineWatchdog";
import { sendIfConfigured } from "../lib/emailDelivery";
import { getAdminNotificationEmail } from "../lib/adminSession";
import { decryptOfflinePinSeed, createOfflineUnlockPin } from "../lib/offlinePin";
import {
  createAndroidProvisioningPayload,
  getAndroidAgentQrSettings,
} from "../lib/androidProvisioning";
import {
  createOfflineReleaseCredential,
  ensureOfflineReleaseCredential,
} from "../lib/offlineReleasePassword";

const router: IRouter = Router();
const REPROVISION_STALE_CHECK_IN_MS = 48 * 60 * 60 * 1000;

router.get("/devices/:deviceId/offline-pin", async (req, res): Promise<void> => {
  const deviceId = Array.isArray(req.params.deviceId)
    ? req.params.deviceId[0]
    : req.params.deviceId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deviceId)) {
    res.status(400).json({ error: "Invalid device ID." });
    return;
  }
  const [device] = await db
    .select({
      id: devicesTable.id,
      imei: devicesTable.imei,
      agentEnrolled: devicesTable.agentEnrolled,
      offlinePinSeedEncrypted: devicesTable.offlinePinSeedEncrypted,
    })
    .from(devicesTable)
    .where(eq(devicesTable.id, deviceId))
    .limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  if (!device.agentEnrolled || !device.offlinePinSeedEncrypted) {
    res.status(409).json({
      error: "The agent must enroll and sync its recovery credential first.",
    });
    return;
  }

  const pin = createOfflineUnlockPin(
    decryptOfflinePinSeed(device.offlinePinSeedEncrypted),
    device.imei,
  );
  res.set("Cache-Control", "no-store, private");
  res.set("Pragma", "no-cache");
  req.log.info({ deviceId: device.id }, "Offline recovery PIN generated");
  res.json(pin);
});

router.get(
  "/devices/:deviceId/offline-release-password",
  async (req, res): Promise<void> => {
    res.set("Cache-Control", "no-store, private");
    res.set("Pragma", "no-cache");
    const deviceId = Array.isArray(req.params.deviceId)
      ? req.params.deviceId[0]
      : req.params.deviceId;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deviceId)) {
      res.status(400).json({ error: "Invalid device ID." });
      return;
    }
    const [device] = await db
      .select({
        id: devicesTable.id,
        customerId: devicesTable.customerId,
        model: devicesTable.model,
      })
      .from(devicesTable)
      .where(eq(devicesTable.id, deviceId))
      .limit(1);
    if (!device) {
      res.status(404).json({ error: "Device not found." });
      return;
    }

    const credential = await ensureOfflineReleaseCredential(device.id);
    await db.insert(activityTable).values({
      eventType: "device.offline_release_password_revealed",
      message: `The administrator viewed the offline release password for ${device.model}.`,
      customerId: device.customerId,
      deviceId: device.id,
    });
    req.log.info({ deviceId: device.id }, "Offline device release password revealed");
    res.json({ offlineReleasePassword: credential.password });
  },
);

async function issueDeviceSetupQr(
  req: Request,
  res: Response,
): Promise<void> {
  const params = GenerateDeviceSetupQrParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [device] = await db
    .select({
      id: devicesTable.id,
      status: devicesTable.status,
      agentEnrolled: devicesTable.agentEnrolled,
      enrollmentTokenHash: devicesTable.enrollmentTokenHash,
      enrollmentTokenGeneration: devicesTable.enrollmentTokenGeneration,
      enrollmentExpiresAt: devicesTable.enrollmentExpiresAt,
    })
    .from(devicesTable)
    .where(eq(devicesTable.id, params.data.deviceId))
    .limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  if (
    device.agentEnrolled ||
    device.status === "Active" ||
    device.status === "Released"
  ) {
    res.status(409).json({
      error:
        "A setup QR is only available before a device is enrolled. Its active agent credential was left unchanged.",
    });
    return;
  }

  const [workspace] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .where(eq(workspaceSettingsTable.id, 1))
    .limit(1);
  const qrSettings = getAndroidAgentQrSettings(workspace?.settings ?? {});
  if (!qrSettings) {
    res.status(409).json({
      error:
        "Save a secure HTTPS APK URL and a valid signing-certificate checksum in Settings before generating a setup QR.",
    });
    return;
  }

  let deviceToken: string | null = null;
  if (device.enrollmentTokenHash) {
    const permanentToken = createEnrollmentToken(
      device.id,
      undefined,
      device.enrollmentTokenGeneration,
    );
    const legacyToken = device.enrollmentTokenGeneration === 0 && device.enrollmentExpiresAt
      ? createEnrollmentToken(device.id, device.enrollmentExpiresAt)
      : null;
    if (
      device.enrollmentTokenHash === hashToken(permanentToken) ||
      device.enrollmentTokenHash === permanentToken
    ) {
      deviceToken = permanentToken;
    } else if (
      legacyToken &&
      (device.enrollmentTokenHash === hashToken(legacyToken) ||
        device.enrollmentTokenHash === legacyToken)
    ) {
      // Preserve already-issued credentials from the old expiring format.
      // Expiry is no longer enforced; the token is consumed only on enrollment.
      deviceToken = legacyToken;
    }
  }

  if (device.enrollmentTokenHash && !deviceToken) {
    req.log.error(
      { deviceId: device.id },
      "Stored setup token cannot be recovered without rotating it",
    );
    res.status(409).json({
      error:
        "This device already has an assigned setup token that cannot be recovered. Its token was not changed.",
    });
    return;
  }

  // Pending records without an assigned credential receive their one
  // permanent token atomically; existing credentials are never rotated.
  if (!deviceToken) {
    const nextToken = createEnrollmentToken(
      device.id,
      undefined,
      device.enrollmentTokenGeneration,
    );
    const tokenCondition = device.enrollmentTokenHash
      ? eq(devicesTable.enrollmentTokenHash, device.enrollmentTokenHash)
      : isNull(devicesTable.enrollmentTokenHash);
    const expiryCondition = device.enrollmentExpiresAt
      ? eq(devicesTable.enrollmentExpiresAt, device.enrollmentExpiresAt)
      : isNull(devicesTable.enrollmentExpiresAt);
    const [updated] = await db
      .update(devicesTable)
      .set({
        enrollmentTokenHash: hashToken(nextToken),
        enrollmentExpiresAt: null,
      })
      .where(
        and(
          eq(devicesTable.id, device.id),
          eq(
            devicesTable.enrollmentTokenGeneration,
            device.enrollmentTokenGeneration,
          ),
          eq(devicesTable.agentEnrolled, false),
          ne(devicesTable.status, "Released"),
          tokenCondition,
          expiryCondition,
        ),
      )
      .returning({
        id: devicesTable.id,
        enrollmentTokenHash: devicesTable.enrollmentTokenHash,
      });
    if (!updated) {
      res.status(409).json({
        error: "The device setup token changed. Refresh the Devices page and try again.",
      });
      return;
    }
    if (updated.enrollmentTokenHash !== hashToken(nextToken)) {
      req.log.error(
        { deviceId: device.id, tokenHashSaved: false },
        "Device setup token hash could not be verified after save",
      );
      res.status(503).json({
        error: "The assigned setup token was not saved correctly. Refresh and retry.",
      });
      return;
    }
    deviceToken = nextToken;
  }

  res.set("Cache-Control", "no-store, private");
  res.set("Pragma", "no-cache");
  req.log.info({ deviceId: device.id }, "Device setup QR token issued");
  res.json(
    GenerateDeviceSetupQrResponse.parse({
      deviceToken,
      provisioningPayload: createAndroidProvisioningPayload(
        qrSettings,
        getSiteUrl(req),
        deviceToken,
      ),
    }),
  );
}

router.post("/devices/:deviceId/setup-qr", async (req, res): Promise<void> => {
  await issueDeviceSetupQr(req, res);
});

router.post(
  "/devices/:deviceId/re-provision",
  async (req, res): Promise<void> => {
    const params = GenerateDeviceSetupQrParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [workspace] = await db
      .select({ settings: workspaceSettingsTable.settings })
      .from(workspaceSettingsTable)
      .where(eq(workspaceSettingsTable.id, 1))
      .limit(1);
    const qrSettings = getAndroidAgentQrSettings(workspace?.settings ?? {});
    if (!qrSettings) {
      res.status(409).json({
        error:
          "Save a secure HTTPS APK URL and a valid signing-certificate checksum in Settings before re-provisioning a device.",
      });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [device] = await tx
        .select({
          id: devicesTable.id,
          customerId: devicesTable.customerId,
          model: devicesTable.model,
          status: devicesTable.status,
          agentEnrolled: devicesTable.agentEnrolled,
          lastSeenAt: devicesTable.lastSeenAt,
          isReprovisioning: devicesTable.isReprovisioning,
          enrollmentTokenGeneration: devicesTable.enrollmentTokenGeneration,
        })
        .from(devicesTable)
        .where(eq(devicesTable.id, params.data.deviceId))
        .for("update")
        .limit(1);

      if (!device) {
        return { status: 404 as const, error: "Device not found." };
      }

      const planInstallments = await tx
        .select({
          status: installmentsTable.status,
          amount: installmentsTable.amount,
          paidAmount: installmentsTable.paidAmount,
        })
        .from(installmentsTable)
        .where(eq(installmentsTable.deviceId, device.id));
      const hasOutstandingBalance = planInstallments.some(
        (installment) => installment.amount - installment.paidAmount > 0.005,
      );
      if (!hasOutstandingBalance) {
        return {
          status: 409 as const,
          error: "Re-provisioning is available only while this plan has an unpaid balance.",
        };
      }

      const earlyReleased = device.status === "Released";
      const activeEnrolled =
        device.agentEnrolled && device.status === "Active";
      const lastCheckInAt = device.lastSeenAt?.getTime();
      const noCheckInFor48Hours =
        device.agentEnrolled &&
        device.status !== "Release Queued" &&
        lastCheckInAt !== undefined &&
        Number.isFinite(lastCheckInAt) &&
        Date.now() - lastCheckInAt >= REPROVISION_STALE_CHECK_IN_MS;
      if (!earlyReleased && !activeEnrolled && !noCheckInFor48Hours) {
        return {
          status: 409 as const,
          error:
            "This device must be early-released or enrolled before it can be reset for re-provisioning.",
        };
      }

      const nextGeneration = device.enrollmentTokenGeneration + 1;
      const nextToken = createEnrollmentToken(
        device.id,
        undefined,
        nextGeneration,
      );
      const [updated] = await tx
        .update(devicesTable)
        .set({
          status: "Pending",
          agentEnrolled: false,
          isReprovisioning: true,
          agentTokenHash: null,
          enrollmentTokenHash: hashToken(nextToken),
          enrollmentTokenGeneration: nextGeneration,
          enrollmentExpiresAt: null,
        })
        .where(
          and(
            eq(devicesTable.id, device.id),
            eq(devicesTable.status, device.status),
            eq(
              devicesTable.enrollmentTokenGeneration,
              device.enrollmentTokenGeneration,
            ),
          ),
        )
        .returning({ id: devicesTable.id });

      if (!updated) {
        return {
          status: 409 as const,
          error: "The device changed while re-provisioning. Refresh Devices and try again.",
        };
      }

      await tx
        .delete(deviceCommandsTable)
        .where(
          and(
            eq(deviceCommandsTable.deviceId, device.id),
            eq(deviceCommandsTable.status, "queued"),
          ),
        );
      await tx.insert(activityTable).values({
        eventType: "device.reprovisioned",
        message: `A fresh single-use setup token was issued for ${device.model}; its existing installment plan and IMEI were retained.`,
        customerId: device.customerId,
        deviceId: device.id,
      });

      return {
        status: 200 as const,
        deviceId: device.id,
        model: device.model,
        deviceToken: nextToken,
      };
    });

    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.set("Cache-Control", "no-store, private");
    res.set("Pragma", "no-cache");
    req.log.info(
      { deviceId: result.deviceId },
      "Eligible device re-provisioned with a fresh single-use token",
    );
    res.json(
      GenerateDeviceSetupQrResponse.parse({
        deviceToken: result.deviceToken,
        provisioningPayload: createAndroidProvisioningPayload(
          qrSettings,
          getSiteUrl(req),
          result.deviceToken,
        ),
      }),
    );
  },
);

function toCalendarDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

function scheduleAmounts(
  principal: number,
  count: number,
  monthlyAmount?: number,
): number[] | null {
  if (monthlyAmount === undefined) return splitMoney(principal, count);
  const totalCents = Math.round(principal * 100);
  const regularCents = Math.round(monthlyAmount * 100);
  if (
    regularCents <= 0 ||
    (count === 1 && regularCents !== totalCents) ||
    (count > 1 && regularCents * (count - 1) >= totalCents)
  ) {
    return null;
  }
  return Array.from({ length: count }, (_, index) =>
    index === count - 1
      ? (totalCents - regularCents * (count - 1)) / 100
      : regularCents / 100,
  );
}

function getSiteUrl(req: Request): string {
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.get("host");
  const forwardedProtocol = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProtocol || req.protocol;
  if (host) return `${protocol}://${host}`;
  return process.env.PUBLIC_APP_URL?.replace(/\/+$/, "") ?? "";
}

function getEndpoint(req: Request): string {
  return `${getSiteUrl(req)}/api/agent/enroll`;
}

async function getDeviceView(deviceId: string) {
  const [row] = await db
    .select({
      id: devicesTable.id,
      customerId: devicesTable.customerId,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      guarantorName: devicesTable.guarantorName,
      guarantorFatherName: devicesTable.guarantorFatherName,
      guarantorCnic: devicesTable.guarantorCnic,
      model: devicesTable.model,
      imei: devicesTable.imei,
      serialNumber: devicesTable.serialNumber,
      principal: devicesTable.principal,
      originalPrice: devicesTable.originalPrice,
      advanceAmount: devicesTable.advanceAmount,
      profitPercent: devicesTable.profitPercent,
      planNotes: devicesTable.planNotes,
      installmentCount: devicesTable.installmentCount,
      startDate: devicesTable.startDate,
      nextDueDate: devicesTable.nextDueDate,
      graceDays: devicesTable.graceDays,
      status: devicesTable.status,
      agentEnrolled: devicesTable.agentEnrolled,
      isReprovisioning: devicesTable.isReprovisioning,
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
  return row ? toDeviceView(row) : undefined;
}

router.get("/devices", async (req, res): Promise<void> => {
  const query = ListDevicesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  // A late in-flight command acknowledgment can race with a confirmed release.
  // If that happens, a fully paid device with no enrolled agent is terminally
  // released; repair the row before serving the admin status filter and list.
  await db
    .update(devicesTable)
    .set({ status: "Released" })
    .where(
      and(
        eq(devicesTable.agentEnrolled, false),
        eq(devicesTable.isReprovisioning, false),
        ne(devicesTable.status, "Released"),
        sql`not exists (
          select 1
          from ${installmentsTable}
          where ${installmentsTable.deviceId} = ${devicesTable.id}
            and ${installmentsTable.amount} - ${installmentsTable.paidAmount} > 0.005
        )`,
      ),
    );
  const term = query.data.search?.trim();
  const rows = await db
    .select({
      id: devicesTable.id,
      customerId: devicesTable.customerId,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      guarantorName: devicesTable.guarantorName,
      guarantorFatherName: devicesTable.guarantorFatherName,
      guarantorCnic: devicesTable.guarantorCnic,
      model: devicesTable.model,
      imei: devicesTable.imei,
      serialNumber: devicesTable.serialNumber,
      principal: devicesTable.principal,
      originalPrice: devicesTable.originalPrice,
      advanceAmount: devicesTable.advanceAmount,
      profitPercent: devicesTable.profitPercent,
      planNotes: devicesTable.planNotes,
      installmentCount: devicesTable.installmentCount,
      startDate: devicesTable.startDate,
      nextDueDate: devicesTable.nextDueDate,
      graceDays: devicesTable.graceDays,
      status: devicesTable.status,
      agentEnrolled: devicesTable.agentEnrolled,
      isReprovisioning: devicesTable.isReprovisioning,
      lastSeenAt: devicesTable.lastSeenAt,
      locationSharingEnabled: devicesTable.locationSharingEnabled,
      locationConsentAt: devicesTable.locationConsentAt,
      lastLatitude: devicesTable.lastLatitude,
      lastLongitude: devicesTable.lastLongitude,
      lastLocationAccuracy: devicesTable.lastLocationAccuracy,
      lastLocationAt: devicesTable.lastLocationAt,
      hasOutstandingBalance: exists(
        db
          .select({ id: installmentsTable.id })
          .from(installmentsTable)
          .where(
            and(
              eq(installmentsTable.deviceId, devicesTable.id),
              sql`${installmentsTable.amount} - ${installmentsTable.paidAmount} > 0.005`,
            ),
          ),
      ),
      createdAt: devicesTable.createdAt,
    })
    .from(devicesTable)
    .innerJoin(customersTable, eq(devicesTable.customerId, customersTable.id))
    .where(
      and(
        query.data.status
          ? eq(devicesTable.status, query.data.status)
          : undefined,
        term
          ? or(
              ilike(customersTable.name, `%${term}%`),
              ilike(customersTable.phone, `%${term}%`),
              ilike(devicesTable.imei, `%${term}%`),
              ilike(devicesTable.model, `%${term}%`),
            )
          : undefined,
      ),
    )
    .orderBy(asc(devicesTable.createdAt));

  const now = Date.now();
  res.json(ListDevicesResponse.parse(rows.map(({ hasOutstandingBalance, ...row }) => ({
    ...toDeviceView(row),
    offlineAlertLevel: getOfflineAlertLevel(
      row.lastSeenAt,
      row.status === "Active" && row.agentEnrolled && Boolean(hasOutstandingBalance),
      now,
    ),
  }))));
});

router.post("/devices", async (req, res): Promise<void> => {
  const body = CreateDeviceBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const customerId = body.data.customerId;
  const [customer] = await db
    .select()
    .from(customersTable)
    .where(eq(customersTable.id, customerId))
    .limit(1);
  if (!customer) {
    res.status(404).json({ error: "Customer not found." });
    return;
  }

  const imei = body.data.imei.replace(/\s/g, "");
  if (!/^[0-9]{8,32}$/.test(imei)) {
    res.status(400).json({
      error: "Enter a valid IMEI containing 8–32 digits with no letters or symbols.",
    });
    return;
  }
  const serialNumber = body.data.serialNumber?.trim() || null;
  const guarantorName = cleanPlanName(body.data.guarantorName);
  const guarantorFatherName = cleanPlanName(body.data.guarantorFatherName);
  const guarantorCnic = normalizePlanCnic(body.data.guarantorCnic);
  if (guarantorName.length < 2 || guarantorFatherName.length < 2 || !guarantorCnic) {
    res.status(400).json({ error: "Enter the guarantor's full name, father name, and a valid 13-digit CNIC." });
    return;
  }
  const normalizedSerial = serialNumber
    ?.toLowerCase()
    .replace(/[\s-]+/g, "");
  const firstDueDate = toCalendarDate(body.data.firstDueDate);
  const startDate = toCalendarDate(body.data.startDate);
  const advanceAmount = body.data.advanceAmount ?? 0;
  const originalPrice =
    body.data.originalPrice ?? body.data.principal + advanceAmount;
  const { remainingCents, principalCents } = calculateFinancedAmounts(
    originalPrice,
    advanceAmount,
    body.data.profitPercent,
  );
  const principal = principalCents / 100;
  if (
    remainingCents <= 0 ||
    (body.data.originalPrice !== undefined &&
      Math.round(body.data.principal * 100) !== principalCents)
  ) {
    res.status(400).json({
      error: "The financed amount must equal the amount remaining after the advance plus profit on that remaining amount.",
    });
    return;
  }
  const amounts = scheduleAmounts(
    principal,
    body.data.installmentCount,
    body.data.monthlyAmount,
  );
  if (!amounts) {
    res.status(400).json({
      error:
        "The monthly amount must leave a positive final installment and match the total when there is only one installment.",
    });
    return;
  }
  let token = "";

  try {
    let device: typeof devicesTable.$inferSelect | undefined;
    for (let attempt = 0; attempt < 5 && !device; attempt += 1) {
      const offlineReleaseCredential = createOfflineReleaseCredential();
      const deviceId = randomUUID();
      token = createEnrollmentToken(deviceId);
      try {
        const outcome = await db.transaction(async (tx) => {
          await tx.execute(
            sql`select id from customers where id = ${customerId} for update`,
          );
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${`device-imei:${imei}`}))`,
          );
          if (normalizedSerial) {
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtext(${`item-serial:${normalizedSerial}`}))`,
            );
          }
          const [duplicateImei] = await tx
            .select({ id: devicesTable.id })
            .from(devicesTable)
            .where(
              sql`regexp_replace(${devicesTable.imei}, '[^0-9]', '', 'g') = ${imei}`,
            )
            .limit(1);
          if (duplicateImei) {
            return { error: "This IMEI is already assigned to another device." } as const;
          }
          if (normalizedSerial) {
            const [duplicateDeviceSerial] = await tx
              .select({ id: devicesTable.id })
              .from(devicesTable)
              .where(
                sql`regexp_replace(lower(trim(${devicesTable.serialNumber})), '[[:space:]-]+', '', 'g') = ${normalizedSerial}`,
              )
              .limit(1);
            const [duplicateItemSerial] = duplicateDeviceSerial
              ? []
              : await tx
                  .select({ id: otherItemPlansTable.id })
                  .from(otherItemPlansTable)
                  .where(
                    sql`regexp_replace(lower(trim(${otherItemPlansTable.serialNumber})), '[[:space:]-]+', '', 'g') = ${normalizedSerial}`,
                  )
                  .limit(1);
            if (duplicateDeviceSerial || duplicateItemSerial) {
              return { error: "This serial number is already assigned to another financed item." } as const;
            }
          }
          const [activeInstallment] = await tx
            .select({ id: installmentsTable.id })
            .from(installmentsTable)
            .leftJoin(
              devicesTable,
              eq(installmentsTable.deviceId, devicesTable.id),
            )
            .leftJoin(
              otherItemPlansTable,
              eq(installmentsTable.otherItemPlanId, otherItemPlansTable.id),
            )
            .where(
              and(
                sql`${installmentsTable.paidAmount} + 0.005 < ${installmentsTable.amount}`,
                or(
                  eq(devicesTable.customerId, customerId),
                  eq(otherItemPlansTable.customerId, customerId),
                ),
              ),
            )
            .limit(1);
          if (activeInstallment) {
            return {
              error:
                "This customer already has an unpaid installment plan. Complete it before creating another plan or device.",
            } as const;
          }
          const [created] = await tx
            .insert(devicesTable)
            .values({
              id: deviceId,
              customerId,
              guarantorName,
              guarantorFatherName,
              guarantorCnic,
              model: body.data.model.trim(),
              imei,
              serialNumber,
              principal,
              originalPrice,
              advanceAmount,
              profitPercent: body.data.profitPercent ?? null,
              planNotes: body.data.planNotes?.trim() || null,
              installmentCount: body.data.installmentCount,
              startDate,
              nextDueDate: firstDueDate,
              graceDays: body.data.graceDays,
              status: "Pending",
              enrollmentTokenHash: hashToken(token),
              offlineReleasePasswordHash: offlineReleaseCredential.hash,
              offlineReleasePasswordEncrypted: offlineReleaseCredential.encrypted,
            })
            .returning();

          await tx.insert(installmentsTable).values(
            amounts.map((amount, index) => ({
              deviceId: created.id,
              installmentNumber: index + 1,
              dueDate: addMonths(firstDueDate, index),
              amount,
            })),
          );
          if (advanceAmount > 0) {
            await tx.insert(paymentsTable).values({
              installmentId: null,
              deviceId: created.id,
              otherItemPlanId: null,
              amount: advanceAmount,
              method: body.data.advancePaymentMethod ?? "Cash",
              reference: null,
              recordedBy: req.adminUserId ?? "admin",
              notes: "Advance received when the plan was created.",
            });
          }

          await tx.insert(activityTable).values({
            eventType: "device.created",
            message: `${created.model} financing schedule created for ${customer.name}.`,
            customerId,
            deviceId: created.id,
          });

          return { device: created } as const;
        });
        if ("error" in outcome) {
          res.status(409).json({ error: outcome.error });
          return;
        }
        device = outcome.device;
      } catch (error) {
        const databaseError = error as { code?: string; constraint?: string };
        if (
          databaseError.code === "23505" &&
          databaseError.constraint === "devices_offline_release_password_hash_unique" &&
          attempt < 4
        ) {
          continue;
        }
        throw error;
      }
    }
    if (!device) {
      res.status(500).json({ error: "A unique offline release password could not be generated." });
      return;
    }

    const view = await getDeviceView(device.id);
    if (!view) {
      res.status(500).json({ error: "Created device could not be loaded." });
      return;
    }
    const adminEmail = getAdminNotificationEmail();
    if (adminEmail) {
      await sendIfConfigured("admin_new_device", adminEmail, {
        customer_name: customer.name,
        customer_phone: customer.phone,
        device_model: device.model,
        imei: device.imei,
        installment_count: String(device.installmentCount),
      });
    }
    req.log.info({ deviceId: device.id }, "Financed device and schedule created");
    const [workspace] = await db
      .select({ settings: workspaceSettingsTable.settings })
      .from(workspaceSettingsTable)
      .where(eq(workspaceSettingsTable.id, 1))
      .limit(1);
    const qrSettings = getAndroidAgentQrSettings(workspace?.settings ?? {});
    const provisioningPayload = qrSettings
      ? createAndroidProvisioningPayload(
          qrSettings,
          getSiteUrl(req),
          token,
        )
      : null;
    res.set("Cache-Control", "no-store, private");
    res.set("Pragma", "no-cache");
    res.status(201).json(
      CreateDeviceResponse.parse({
        device: view,
        enrollmentToken: token,
        enrollmentEndpoint: getEndpoint(req),
        provisioningPayload,
      }),
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      const constraint = "constraint" in error ? error.constraint : undefined;
      res.status(409).json({
        error:
          constraint === "devices_offline_release_password_hash_unique"
            ? "A unique offline release password could not be allocated. Try creating the device again."
            : constraint === "devices_imei_unique"
              ? "This IMEI is already assigned to another device."
            : "A device with this IMEI already exists.",
      });
      return;
    }
    throw error;
  }
});

router.post("/devices/:deviceId/actions", async (req, res): Promise<void> => {
  const params = QueueDeviceActionParams.safeParse(req.params);
  const body = QueueDeviceActionBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({
      error: params.error?.message ?? body.error?.message ?? "Invalid request.",
    });
    return;
  }

  const [device] = await db
    .select()
    .from(devicesTable)
    .where(eq(devicesTable.id, params.data.deviceId))
    .limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  if (!device.agentEnrolled || !device.agentTokenHash) {
    res.status(409).json({
      error:
        "No enrolled Android Device Owner agent is connected. The action cannot be applied.",
    });
    return;
  }
  if (device.status === "Released") {
    res.status(409).json({ error: "A released device cannot receive new actions." });
    return;
  }
  if (
    body.data.action === "grace_unlock" &&
    body.data.durationMinutes === undefined
  ) {
    res.status(400).json({
      error: "Choose how many minutes the temporary grace unlock should last.",
    });
    return;
  }
  if (
    body.data.action !== "grace_unlock" &&
    body.data.durationMinutes !== undefined
  ) {
    res.status(400).json({
      error: "A duration is only valid for a temporary grace unlock.",
    });
    return;
  }
  if (body.data.action === "grace_unlock") {
    const [unpaid] = await db
      .select({ value: sql<number>`count(*)` })
      .from(installmentsTable)
      .where(
        and(
          eq(installmentsTable.deviceId, device.id),
          sql`${installmentsTable.paidAmount} < ${installmentsTable.amount}`,
        ),
      );
    if (Number(unpaid.value) === 0) {
      res.status(409).json({
        error: "The balance is fully paid. Use Release instead of a temporary grace unlock.",
      });
      return;
    }
  }

  let releaseHasUnpaidBalance = false;
  if (body.data.action === "release") {
    const [unpaid] = await db
      .select({ value: sql<number>`count(*)` })
      .from(installmentsTable)
      .where(
        and(
          eq(installmentsTable.deviceId, device.id),
          sql`${installmentsTable.paidAmount} < ${installmentsTable.amount}`,
        ),
      );
    releaseHasUnpaidBalance = Number(unpaid.value) > 0;
  }

  const pending = await db
    .select()
    .from(deviceCommandsTable)
    .where(
      and(
        eq(deviceCommandsTable.deviceId, device.id),
        eq(deviceCommandsTable.status, "queued"),
      ),
    );
  const supersededCommand =
    pending.length === 1 &&
    ((body.data.action === "unlock" && pending[0].action === "lock") ||
      (body.data.action === "lock" &&
        (pending[0].action === "unlock" ||
          pending[0].action === "grace_unlock")))
      ? pending[0]
      : null;
  if (pending.length && !supersededCommand) {
    res.status(409).json({ error: "Another action is already waiting for the agent." });
    return;
  }

  const graceUnlockUntil =
    body.data.action === "grace_unlock"
      ? new Date(Date.now() + (body.data.durationMinutes ?? 0) * 60_000).toISOString()
      : null;
  const commandMessage =
    body.data.action === "grace_unlock"
      ? graceUnlockUntil
      : body.data.message ?? null;
  const nextStatus = {
    lock: "Lock Queued",
    unlock: "Unlock Queued",
    grace_unlock: "Unlock Queued",
    release: "Release Queued",
    siren: device.status,
  } as const;
  const [command] = await db.transaction(async (tx) => {
    if (supersededCommand) {
      await tx
        .update(deviceCommandsTable)
        .set({
          status: "failed",
          resultDetails: `Superseded by an administrator ${body.data.action.replaceAll("_", " ")} request.`,
        })
        .where(
          and(
            eq(deviceCommandsTable.id, supersededCommand.id),
            eq(deviceCommandsTable.status, "queued"),
          ),
        );
    }
    const [createdCommand] = await tx
      .insert(deviceCommandsTable)
      .values({
        deviceId: device.id,
        action: body.data.action,
        message: commandMessage,
        previousDeviceStatus:
          supersededCommand?.previousDeviceStatus ?? device.status,
        requestedBy: req.adminUserId ?? "admin",
      })
      .returning();
    await tx
      .update(devicesTable)
      .set({
        status: nextStatus[body.data.action],
        ...(body.data.action === "lock"
          ? { lockMessage: body.data.message ?? null }
          : {}),
      })
      .where(eq(devicesTable.id, device.id));
    await tx.insert(activityTable).values({
      eventType: `device.${body.data.action}_queued`,
      message:
        body.data.action === "grace_unlock"
          ? `A temporary grace unlock was queued for ${device.model} until ${graceUnlockUntil}; it does not record a payment.`
          : body.data.action === "release"
            ? `A ${releaseHasUnpaidBalance ? "early " : ""}release request was queued for ${device.model}; the installment plan and remaining balance are unchanged.`
          : supersededCommand
            ? `A pending ${supersededCommand.action.replaceAll("_", " ")} request for ${device.model} was replaced with a ${body.data.action.replaceAll("_", " ")} request; the enrolled agent must confirm it.`
            : `${body.data.action} request queued for ${device.model}; the enrolled agent must confirm it.`,
      customerId: device.customerId,
      deviceId: device.id,
    });
    return [createdCommand];
  });

  const view = await getDeviceView(device.id);
  if (!view) {
    res.status(500).json({ error: "Updated device could not be loaded." });
    return;
  }
  res.status(202).json(
    QueueDeviceActionResponse.parse({
      device: view,
      commandId: command.id,
      commandStatus: "queued",
      message:
        "Request queued. The device will only change state after its enrolled agent confirms the action.",
    }),
  );
});

router.patch("/devices/:deviceId", async (req, res): Promise<void> => {
  const params = UpdateDeviceScheduleParams.safeParse(req.params);
  const body = UpdateDeviceScheduleBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({
      error: params.error?.message ?? body.error?.message ?? "Invalid request.",
    });
    return;
  }
  if (
    !body.data.nextDueDate &&
    !body.data.startDate &&
    body.data.principal === undefined &&
    body.data.monthlyAmount === undefined &&
    body.data.installmentCount === undefined &&
    body.data.graceDays === undefined &&
    body.data.profitPercent === undefined &&
    body.data.planNotes === undefined
  ) {
    res.status(400).json({
      error: "Provide a new due date, grace period, profit markup, or plan notes.",
    });
    return;
  }
  const outcome = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM devices WHERE id = ${params.data.deviceId} FOR UPDATE`,
    );
    const [current] = await tx
      .select()
      .from(devicesTable)
      .where(eq(devicesTable.id, params.data.deviceId))
      .limit(1);
    if (!current) return { error: "Device not found." as const };

    await tx.execute(
      sql`SELECT id FROM installments WHERE device_id = ${current.id} FOR UPDATE`,
    );
    const schedule = await tx
      .select()
      .from(installmentsTable)
      .where(eq(installmentsTable.deviceId, current.id))
      .orderBy(asc(installmentsTable.installmentNumber));
    const isUpdatingRepaymentSchedule =
      body.data.nextDueDate !== undefined ||
      body.data.graceDays !== undefined;
    const planIsPaidOff =
      ["completed", "paid off"].includes(String(current.status).toLowerCase()) ||
      (schedule.length > 0 &&
        schedule.every(
          (installment) =>
            installment.amount - installment.paidAmount <= 0.005,
        ));
    if (isUpdatingRepaymentSchedule && planIsPaidOff) {
      return {
        error:
          "Cannot modify repayment schedule for a fully paid installment plan.",
      } as const;
    }
    const [paymentHistory] = await tx
      .select({ id: paymentsTable.id })
      .from(paymentsTable)
      .innerJoin(
        installmentsTable,
        eq(paymentsTable.installmentId, installmentsTable.id),
      )
      .where(eq(installmentsTable.deviceId, current.id))
      .limit(1);
    const hasPaymentHistory =
      Boolean(paymentHistory) ||
      schedule.some((installment) => installment.paidAmount > 0);
    const startDate = body.data.startDate
      ? toCalendarDate(body.data.startDate)
      : current.startDate;
    const principal = body.data.principal ?? current.principal;
    const installmentCount =
      body.data.installmentCount ?? current.installmentCount;
    const principalChanged =
      Math.round(principal * 100) !==
      Math.round(Number(current.principal) * 100);
    const installmentCountChanged =
      installmentCount !== current.installmentCount;
    const monthlyAmountChanged =
      body.data.monthlyAmount !== undefined &&
      (schedule[0] === undefined ||
        Math.round(body.data.monthlyAmount * 100) !==
          Math.round(Number(schedule[0].amount) * 100));
    const startDateChanged = startDate !== current.startDate;
    const rebuildSchedule =
      principalChanged || installmentCountChanged || monthlyAmountChanged;
    const changesPlanTerms =
      rebuildSchedule || startDateChanged;

    if (changesPlanTerms && hasPaymentHistory) {
      return {
        error:
          "Plan start, amount, and installment terms cannot be changed after a payment has been recorded.",
      } as const;
    }
    if (
      changesPlanTerms &&
      ["Released", "Release Queued"].includes(current.status)
    ) {
      return {
        error: "A released device plan cannot be changed.",
      } as const;
    }

    const amounts = rebuildSchedule
      ? scheduleAmounts(principal, installmentCount, body.data.monthlyAmount)
      : null;
    if (rebuildSchedule && !amounts) {
      return {
        error:
          "The monthly amount must leave a positive final installment and match the total when there is only one installment.",
      } as const;
    }

    const nextDueDate = body.data.nextDueDate
      ? toCalendarDate(body.data.nextDueDate)
      : current.nextDueDate;
    const firstUnpaid = schedule.find(
      (installment) =>
        installment.paidAmount + 0.005 < installment.amount,
    );
    const nextDueDateChanged = Boolean(
      body.data.nextDueDate &&
        (!firstUnpaid || nextDueDate !== firstUnpaid.dueDate),
    );
    if (rebuildSchedule) {
      await tx
        .delete(installmentsTable)
        .where(eq(installmentsTable.deviceId, current.id));
      await tx.insert(installmentsTable).values(
        (amounts ?? []).map((amount, index) => ({
          deviceId: current.id,
          installmentNumber: index + 1,
          dueDate: addMonths(nextDueDate, index),
          amount,
        })),
      );
    } else if (nextDueDateChanged) {
      const unpaid = schedule.filter(
        (installment) =>
          installment.paidAmount + 0.005 < installment.amount,
      );
      for (const [index, installment] of unpaid.entries()) {
        await tx
          .update(installmentsTable)
          .set({ dueDate: addMonths(nextDueDate, index) })
          .where(eq(installmentsTable.id, installment.id));
      }
    }

    const [updated] = await tx
      .update(devicesTable)
      .set({
        ...((nextDueDateChanged || rebuildSchedule)
          ? { nextDueDate }
          : {}),
        ...(body.data.startDate ? { startDate } : {}),
        ...(body.data.principal !== undefined ? { principal } : {}),
        ...(body.data.installmentCount !== undefined
          ? { installmentCount }
          : {}),
        ...(body.data.graceDays !== undefined
          ? { graceDays: body.data.graceDays }
          : {}),
        ...(body.data.profitPercent !== undefined
          ? { profitPercent: body.data.profitPercent }
          : {}),
        ...(body.data.planNotes !== undefined
          ? { planNotes: body.data.planNotes?.trim() || null }
          : {}),
      })
      .where(eq(devicesTable.id, current.id))
      .returning();

    await tx.insert(activityTable).values({
      eventType: "device.schedule_updated",
      message: `Schedule updated for ${current.model}.`,
      customerId: current.customerId,
      deviceId: current.id,
    });
    return { updated };
  });
  if ("error" in outcome) {
    res
      .status(outcome.error === "Device not found." ? 404 : 409)
      .json({ error: outcome.error });
    return;
  }
  const view = await getDeviceView(outcome.updated.id);
  if (!view) {
    res.status(500).json({ error: "Updated device could not be loaded." });
    return;
  }
  res.json(UpdateDeviceScheduleResponse.parse(view));
});

export default router;
