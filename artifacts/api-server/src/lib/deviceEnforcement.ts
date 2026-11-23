import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  activityTable,
  customersTable,
  db,
  deviceCommandsTable,
  devicesTable,
  installmentsTable,
} from "@workspace/db";
import { logger } from "./logger";
import { sendIfConfigured } from "./emailDelivery";
import {
  getTodayCalendarDate,
  isInInstallmentGracePeriod,
  isPastInstallmentGracePeriod,
} from "./security";
import { getAdminNotificationEmail } from "./adminSession";

const schedulerLockId = 736201614;

export async function applyDueState(deviceId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const lock = await tx.execute(
      sql`select pg_try_advisory_xact_lock(${schedulerLockId}) as locked`,
    );
    const acquired = Boolean(
      (lock as unknown as { rows?: { locked?: boolean }[] }).rows?.[0]?.locked,
    );
    if (!acquired) return;

    const [device] = await tx
      .select()
      .from(devicesTable)
      .where(eq(devicesTable.id, deviceId))
      .limit(1);
    if (!device || !device.agentEnrolled || device.status === "Released") return;

    const [graceUnlock] = await tx
      .select({ message: deviceCommandsTable.message })
      .from(deviceCommandsTable)
      .where(
        and(
          eq(deviceCommandsTable.deviceId, device.id),
          eq(deviceCommandsTable.action, "grace_unlock"),
          or(
            eq(deviceCommandsTable.status, "queued"),
            eq(deviceCommandsTable.status, "applied"),
          ),
        ),
      )
      .orderBy(desc(deviceCommandsTable.createdAt))
      .limit(1);
    const graceUnlockUntil = graceUnlock?.message
      ? new Date(graceUnlock.message).getTime()
      : Number.NaN;
    if (Number.isFinite(graceUnlockUntil) && graceUnlockUntil > Date.now()) return;

    const today = getTodayCalendarDate();
    const [nextInstallment] = await tx
      .select({ dueDate: installmentsTable.dueDate })
      .from(installmentsTable)
      .where(
        and(
          eq(installmentsTable.deviceId, device.id),
          sql`${installmentsTable.paidAmount} + 0.005 < ${installmentsTable.amount}`,
        ),
      )
      .orderBy(
        asc(installmentsTable.dueDate),
        asc(installmentsTable.installmentNumber),
      )
      .limit(1);
    if (!nextInstallment) return;
    if (device.nextDueDate !== nextInstallment.dueDate) {
      await tx
        .update(devicesTable)
        .set({ nextDueDate: nextInstallment.dueDate })
        .where(eq(devicesTable.id, device.id));
    }

    const isOverdue = isPastInstallmentGracePeriod(
      nextInstallment.dueDate,
      device.graceDays,
      today,
    );
    const isInGrace = isInInstallmentGracePeriod(
      nextInstallment.dueDate,
      device.graceDays,
      today,
    );

    if (isOverdue && device.status !== "Lock Queued" && device.status !== "Locked") {
      await tx.insert(deviceCommandsTable).values({
        deviceId: device.id,
        action: "lock",
        message: device.lockMessage ?? "An installment is overdue after the agreed grace period.",
        previousDeviceStatus: device.status,
        requestedBy: "system",
      });
      await tx
        .update(devicesTable)
        .set({ status: "Lock Queued" })
        .where(eq(devicesTable.id, device.id));
      await tx.insert(activityTable).values({
        eventType: "device.overdue_lock_queued",
        message: `A lock request was queued for ${device.model} after its grace period. The agent must confirm the action.`,
        customerId: device.customerId,
        deviceId: device.id,
      });
    } else if (isInGrace && device.status === "Active") {
      await tx
        .update(devicesTable)
        .set({ status: "Grace Period" })
        .where(eq(devicesTable.id, device.id));
      await tx.insert(activityTable).values({
        eventType: "device.grace_period",
        message: `${device.model} entered its configured payment grace period.`,
        customerId: device.customerId,
        deviceId: device.id,
      });
    } else if (!isInGrace && device.status === "Grace Period") {
      await tx
        .update(devicesTable)
        .set({ status: "Active" })
        .where(eq(devicesTable.id, device.id));
      await tx.insert(activityTable).values({
        eventType: "device.grace_period_ended",
        message: `${device.model} returned to active status because its next unpaid installment is not in a grace period.`,
        customerId: device.customerId,
        deviceId: device.id,
      });
    }
  });
}

export async function runOverdueSweep(): Promise<void> {
  const emailTargets: { email: string; customerName: string; phone: string; model: string; imei: string }[] = [];
  await db.transaction(async (tx) => {
    const lock = await tx.execute(
      sql`select pg_try_advisory_xact_lock(${schedulerLockId}) as locked`,
    );
    const acquired = Boolean(
      (lock as unknown as { rows?: { locked?: boolean }[] }).rows?.[0]?.locked,
    );
    if (!acquired) return;

    const today = getTodayCalendarDate();
    const graceUnlockCommands = await tx
      .select({
        deviceId: deviceCommandsTable.deviceId,
        message: deviceCommandsTable.message,
      })
      .from(deviceCommandsTable)
      .where(
        and(
          eq(deviceCommandsTable.action, "grace_unlock"),
          or(
            eq(deviceCommandsTable.status, "queued"),
            eq(deviceCommandsTable.status, "applied"),
          ),
        ),
      );
    const graceUnlockedDeviceIds = new Set(
      graceUnlockCommands
        .filter((command) => {
          const until = command.message ? new Date(command.message).getTime() : NaN;
          return Number.isFinite(until) && until > Date.now();
        })
        .map((command) => command.deviceId),
    );
    const eligibleDevices = await tx
      .select({
        id: devicesTable.id,
        customerId: devicesTable.customerId,
        model: devicesTable.model,
        status: devicesTable.status,
        imei: devicesTable.imei,
        storedNextDueDate: devicesTable.nextDueDate,
        graceDays: devicesTable.graceDays,
        customerName: customersTable.name,
        customerPhone: customersTable.phone,
      })
      .from(devicesTable)
      .innerJoin(customersTable, eq(customersTable.id, devicesTable.customerId))
      .where(
        and(
          eq(devicesTable.agentEnrolled, true),
          or(
            eq(devicesTable.status, "Active"),
            eq(devicesTable.status, "Grace Period"),
          ),
        ),
      );
    const eligibleDeviceIds = eligibleDevices.map((device) => device.id);
    const unpaidInstallments = eligibleDeviceIds.length
      ? await tx
          .select({
            deviceId: installmentsTable.deviceId,
            dueDate: installmentsTable.dueDate,
          })
          .from(installmentsTable)
          .where(
            and(
              isNotNull(installmentsTable.deviceId),
              inArray(installmentsTable.deviceId, eligibleDeviceIds),
              sql`${installmentsTable.paidAmount} + 0.005 < ${installmentsTable.amount}`,
            ),
          )
          .orderBy(
            asc(installmentsTable.dueDate),
            asc(installmentsTable.installmentNumber),
          )
      : [];
    const nextUnpaidDueDateByDevice = new Map<string, string>();
    for (const installment of unpaidInstallments) {
      if (
        installment.deviceId &&
        !nextUnpaidDueDateByDevice.has(installment.deviceId)
      ) {
        nextUnpaidDueDateByDevice.set(
          installment.deviceId,
          installment.dueDate,
        );
      }
    }

    for (const device of eligibleDevices) {
      const nextDueDate = nextUnpaidDueDateByDevice.get(device.id);
      if (!nextDueDate) continue;
      if (device.storedNextDueDate !== nextDueDate) {
        await tx
          .update(devicesTable)
          .set({ nextDueDate })
          .where(eq(devicesTable.id, device.id));
      }
      if (graceUnlockedDeviceIds.has(device.id)) continue;
      const overdue = isPastInstallmentGracePeriod(
        nextDueDate,
        device.graceDays,
        today,
      );
      const inGrace = isInInstallmentGracePeriod(
        nextDueDate,
        device.graceDays,
        today,
      );
      if (overdue) {
        await tx.insert(deviceCommandsTable).values({
          deviceId: device.id,
          action: "lock",
          message: "An installment is overdue after the agreed grace period.",
          previousDeviceStatus: device.status,
          requestedBy: "system",
        });
        await tx
          .update(devicesTable)
          .set({ status: "Lock Queued" })
          .where(eq(devicesTable.id, device.id));
        await tx.insert(activityTable).values({
          eventType: "device.overdue_lock_queued",
          message: `A lock request was queued for ${device.model} after its installment-specific grace period. The agent must confirm the action.`,
          customerId: device.customerId,
          deviceId: device.id,
        });
        emailTargets.push({
          email: "",
          customerName: device.customerName,
          phone: device.customerPhone,
          model: device.model,
          imei: device.imei,
        });
      } else if (inGrace && device.status === "Active") {
        await tx
          .update(devicesTable)
          .set({ status: "Grace Period" })
          .where(eq(devicesTable.id, device.id));
        await tx.insert(activityTable).values({
          eventType: "device.grace_period",
          message: `${device.model} entered its configured payment grace period for the next unpaid installment.`,
          customerId: device.customerId,
          deviceId: device.id,
        });
      } else if (!inGrace && device.status === "Grace Period") {
        await tx
          .update(devicesTable)
          .set({ status: "Active" })
          .where(eq(devicesTable.id, device.id));
        await tx.insert(activityTable).values({
          eventType: "device.grace_period_ended",
          message: `${device.model} returned to active status because its next unpaid installment is not in a grace period.`,
          customerId: device.customerId,
          deviceId: device.id,
        });
      }
    }
  });

  if (emailTargets.length) {
    const adminEmail = getAdminNotificationEmail();
    if (adminEmail) {
      await Promise.all(
        emailTargets.map((device) =>
          sendIfConfigured("admin_overdue_device", adminEmail, {
            customer_name: device.customerName,
            customer_phone: device.phone,
            device_model: device.model,
            imei: device.imei,
          }),
        ),
      );
    }
  }
}

export function startDeviceEnforcementScheduler(): void {
  const run = () => {
    void runOverdueSweep().catch((error) => {
      logger.error({ err: error }, "Overdue device sweep failed");
    });
  };
  run();
  const timer = setInterval(run, 60_000);
  timer.unref();
}
