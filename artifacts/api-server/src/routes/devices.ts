import { Router, type IRouter, type Request } from "express";
import {
  and,
  asc,
  eq,
  ilike,
  or,
  sql,
} from "drizzle-orm";
import {
  CreateDeviceBody,
  CreateDeviceResponse,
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
} from "@workspace/db";
import { addMonths, createOpaqueToken, hashToken, splitMoney } from "../lib/security";
import { toDeviceView } from "../lib/deviceViews";
import { sendIfConfigured } from "../lib/emailDelivery";
import { getAdminNotificationEmail } from "../lib/adminSession";
import { decryptOfflinePinSeed, createOfflineUnlockPin } from "../lib/offlinePin";

const router: IRouter = Router();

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

function toCalendarDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

function getEndpoint(req: Request): string {
  if (process.env.PUBLIC_APP_URL) {
    return `${process.env.PUBLIC_APP_URL.replace(/\/$/, "")}/api/agent/enroll`;
  }
  const host = req.get("host");
  const forwardedProtocol = req.get("x-forwarded-proto")?.split(",")[0];
  const protocol = forwardedProtocol || req.protocol;
  return `${protocol}://${host}/api/agent/enroll`;
}

async function getDeviceView(deviceId: string) {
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
      agentEnrolled: devicesTable.agentEnrolled,
      lastSeenAt: devicesTable.lastSeenAt,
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
  const term = query.data.search?.trim();
  const rows = await db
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
      agentEnrolled: devicesTable.agentEnrolled,
      lastSeenAt: devicesTable.lastSeenAt,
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

  res.json(ListDevicesResponse.parse(rows.map(toDeviceView)));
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
    res.status(400).json({ error: "IMEI must contain 8–32 digits." });
    return;
  }
  const firstDueDate = toCalendarDate(body.data.firstDueDate);
  const startDate = toCalendarDate(body.data.startDate);
  const token = createOpaqueToken();
  const enrollmentExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  try {
    const device = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(devicesTable)
        .values({
          customerId,
          model: body.data.model.trim(),
          imei,
          serialNumber: body.data.serialNumber?.trim() || null,
          principal: body.data.principal,
          profitPercent: body.data.profitPercent ?? null,
          planNotes: body.data.planNotes?.trim() || null,
          installmentCount: body.data.installmentCount,
          startDate,
          nextDueDate: firstDueDate,
          graceDays: body.data.graceDays,
          status: "Pending",
          enrollmentTokenHash: hashToken(token),
          enrollmentExpiresAt,
        })
        .returning();

      const amounts = splitMoney(body.data.principal, body.data.installmentCount);
      await tx.insert(installmentsTable).values(
        amounts.map((amount, index) => ({
          deviceId: created.id,
          installmentNumber: index + 1,
          dueDate: addMonths(firstDueDate, index),
          amount,
        })),
      );

      await tx.insert(activityTable).values({
        eventType: "device.created",
        message: `${created.model} financing schedule created for ${customer.name}.`,
        customerId,
        deviceId: created.id,
      });

      return created;
    });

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
    res.status(201).json(
      CreateDeviceResponse.parse({
        device: view,
        enrollmentToken: token,
        enrollmentEndpoint: getEndpoint(req),
      }),
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      res.status(409).json({ error: "A device with this IMEI already exists." });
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
    if (Number(unpaid.value) > 0) {
      res.status(409).json({
        error: "The device can only be released after every installment is paid.",
      });
      return;
    }
  }

  const pending = await db
    .select()
    .from(deviceCommandsTable)
    .where(
      and(
        eq(deviceCommandsTable.deviceId, device.id),
        eq(deviceCommandsTable.status, "queued"),
      ),
    )
    .limit(1);
  if (pending.length) {
    res.status(409).json({ error: "Another action is already waiting for the agent." });
    return;
  }

  const nextStatus = {
    lock: "Lock Queued",
    unlock: "Unlock Queued",
    release: "Release Queued",
    siren: device.status,
  } as const;
  const [command] = await db.transaction(async (tx) => {
    const [createdCommand] = await tx
      .insert(deviceCommandsTable)
      .values({
        deviceId: device.id,
        action: body.data.action,
        message: body.data.message ?? null,
        previousDeviceStatus: device.status,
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
      message: `${body.data.action} request queued for ${device.model}; the enrolled agent must confirm it.`,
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
    body.data.graceDays === undefined &&
    body.data.profitPercent === undefined &&
    body.data.planNotes === undefined
  ) {
    res.status(400).json({
      error: "Provide a new due date, grace period, profit markup, or plan notes.",
    });
    return;
  }
  const [current] = await db
    .select()
    .from(devicesTable)
    .where(eq(devicesTable.id, params.data.deviceId))
    .limit(1);
  if (!current) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  const [updated] = await db
    .transaction(async (tx) => {
      if (body.data.nextDueDate) {
        const [nextUnpaid] = await tx
          .select()
          .from(installmentsTable)
          .where(
            and(
              eq(installmentsTable.deviceId, current.id),
              sql`${installmentsTable.paidAmount} < ${installmentsTable.amount}`,
            ),
          )
          .orderBy(asc(installmentsTable.installmentNumber))
          .limit(1);
        if (nextUnpaid) {
          await tx
            .update(installmentsTable)
            .set({ dueDate: toCalendarDate(body.data.nextDueDate) })
            .where(eq(installmentsTable.id, nextUnpaid.id));
        }
      }
      return tx
        .update(devicesTable)
        .set({
          ...(body.data.nextDueDate
            ? { nextDueDate: toCalendarDate(body.data.nextDueDate) }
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
    });
  await db.insert(activityTable).values({
    eventType: "device.schedule_updated",
    message: `Schedule updated for ${current.model}.`,
    customerId: current.customerId,
    deviceId: current.id,
  });
  const view = await getDeviceView(updated.id);
  if (!view) {
    res.status(500).json({ error: "Updated device could not be loaded." });
    return;
  }
  res.json(UpdateDeviceScheduleResponse.parse(view));
});

export default router;
