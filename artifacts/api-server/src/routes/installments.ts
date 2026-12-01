import { Router, type IRouter } from "express";
import { and, asc, eq, ilike, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  ListInstallmentsQueryParams,
  ListInstallmentsResponse,
  RecordPaymentBody,
  RecordPaymentParams,
  RecordPaymentResponse,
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
} from "@workspace/db";
import { sendIfConfigured } from "../lib/emailDelivery";
import { getAdminNotificationEmail } from "../lib/adminSession";
import { getShopDisplayName } from "../lib/brand";
import {
  getTodayCalendarDate,
  isInInstallmentGracePeriod,
  isPastInstallmentGracePeriod,
} from "../lib/security";

const router: IRouter = Router();

router.get("/installments", async (req, res): Promise<void> => {
  const query = ListInstallmentsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const term = query.data.search?.trim();
  const today = getTodayCalendarDate();
  const rows = await db
    .select({
      id: installmentsTable.id,
      deviceId: devicesTable.id,
      otherItemPlanId: otherItemPlansTable.id,
      category: sql<"Mobile Phone" | "Other Item">`case when ${devicesTable.id} is not null then 'Mobile Phone' else 'Other Item' end`,
      customerId: sql<string>`coalesce(${devicesTable.customerId}, ${otherItemPlansTable.customerId})`,
      installmentNumber: installmentsTable.installmentNumber,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      model: sql<string>`coalesce(${devicesTable.model}, ${otherItemPlansTable.itemDescription})`,
      dueDate: installmentsTable.dueDate,
      amount: installmentsTable.amount,
      paidAmount: installmentsTable.paidAmount,
      paidAt: installmentsTable.paidAt,
    })
    .from(installmentsTable)
    .leftJoin(devicesTable, eq(installmentsTable.deviceId, devicesTable.id))
    .leftJoin(
      otherItemPlansTable,
      eq(installmentsTable.otherItemPlanId, otherItemPlansTable.id),
    )
    .innerJoin(
      customersTable,
      eq(
        customersTable.id,
        sql`coalesce(${devicesTable.customerId}, ${otherItemPlansTable.customerId})`,
      ),
    )
    .where(
      and(
        term
          ? or(
              ilike(customersTable.name, `%${term}%`),
              ilike(customersTable.phone, `%${term}%`),
              ilike(sql<string>`coalesce(${devicesTable.model}, ${otherItemPlansTable.itemDescription})`, `%${term}%`),
              ilike(devicesTable.imei, `%${term}%`),
            )
          : undefined,
        query.data.status === "paid"
          ? sql`${installmentsTable.paidAmount} >= ${installmentsTable.amount}`
          : undefined,
        query.data.status === "due"
          ? and(
              sql`${installmentsTable.paidAmount} < ${installmentsTable.amount}`,
              sql`${installmentsTable.dueDate} >= ${today}::date`,
            )
          : undefined,
        query.data.status === "overdue"
          ? and(
              sql`${installmentsTable.paidAmount} < ${installmentsTable.amount}`,
              lt(installmentsTable.dueDate, today),
            )
          : undefined,
      ),
    )
    .orderBy(asc(installmentsTable.dueDate), asc(installmentsTable.installmentNumber));

  const response = rows.map((row) => ({
    ...row,
    status:
      row.paidAmount >= row.amount
        ? "Paid"
        : row.dueDate < today
          ? "Overdue"
          : "Due",
  }));
  res.json(ListInstallmentsResponse.parse(response));
});

router.post(
  "/installments/:installmentId/payments",
  async (req, res): Promise<void> => {
    const params = RecordPaymentParams.safeParse(req.params);
    const body = RecordPaymentBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({
        error: params.error?.message ?? body.error?.message ?? "Invalid request.",
      });
      return;
    }

    const outcome = await db.transaction(async (tx) => {
      const today = getTodayCalendarDate();
      // Serialize concurrent payments on the same installment before checking its balance.
      await tx.execute(
        sql`SELECT id FROM installments WHERE id = ${params.data.installmentId} FOR UPDATE`,
      );
      const [installment] = await tx
        .select({
          installment: installmentsTable,
          device: devicesTable,
          otherItemPlan: otherItemPlansTable,
          customer: customersTable,
        })
        .from(installmentsTable)
        .leftJoin(devicesTable, eq(installmentsTable.deviceId, devicesTable.id))
        .leftJoin(
          otherItemPlansTable,
          eq(installmentsTable.otherItemPlanId, otherItemPlansTable.id),
        )
        .innerJoin(
          customersTable,
          eq(
            customersTable.id,
            sql`coalesce(${devicesTable.customerId}, ${otherItemPlansTable.customerId})`,
          ),
        )
        .where(eq(installmentsTable.id, params.data.installmentId))
        .limit(1);
      if (!installment) return { error: "Installment not found." as const };

      const current = installment.installment;
      const device = installment.device;
      const otherItemPlan = installment.otherItemPlan;
      const planId = device?.id ?? otherItemPlan?.id;
      const model = device?.model ?? otherItemPlan?.itemDescription ?? "item";
      if (!planId) return { error: "Installment plan not found." as const };
      const outstanding = Number((current.amount - current.paidAmount).toFixed(2));
      if (body.data.amount > outstanding + 0.005) {
        return {
          error: `Payment exceeds the remaining installment balance (${outstanding.toFixed(2)}).` as const,
        };
      }
      if (outstanding <= 0) {
        return { error: "This installment is already fully paid." as const };
      }

      const nextPaid = Number((current.paidAmount + body.data.amount).toFixed(2));
      const isPaid = nextPaid + 0.005 >= current.amount;
      const paymentDate = body.data.paidAt
        ? new Date(
            `${body.data.paidAt.toISOString().slice(0, 10)}T12:00:00.000Z`,
          )
        : new Date();
      await tx.insert(paymentsTable).values({
        installmentId: current.id,
        amount: body.data.amount,
        method: body.data.method,
        reference: body.data.reference?.trim() || null,
        notes: body.data.notes?.trim() || "",
        recordedBy: req.adminUserId ?? "admin",
        paidAt: paymentDate,
      });
      const [paymentDates] = await tx
        .select({
          latestPaidAt: sql<Date | null>`max(${paymentsTable.paidAt})`.mapWith(
            paymentsTable.paidAt,
          ),
        })
        .from(paymentsTable)
        .where(
          and(
            eq(paymentsTable.installmentId, current.id),
            isNull(paymentsTable.voidedAt),
          ),
        );
      const paidAt = isPaid ? paymentDates?.latestPaidAt ?? paymentDate : null;
      const [updated] = await tx
        .update(installmentsTable)
        .set({
          paidAmount: isPaid ? current.amount : nextPaid,
          status: isPaid ? "Paid" : "Due",
          paidAt,
        })
        .where(eq(installmentsTable.id, current.id))
        .returning();

      const allInstallments = await tx
        .select()
        .from(installmentsTable)
        .where(device
          ? eq(installmentsTable.deviceId, device.id)
          : eq(installmentsTable.otherItemPlanId, planId))
        .orderBy(asc(installmentsTable.installmentNumber));
      const updatedList = allInstallments.map((row) =>
        row.id === updated.id ? updated : row,
      );
      const fullyPaid = updatedList.every(
        (row) => row.paidAmount + 0.005 >= row.amount,
      );
      const hasPastGraceBalance = updatedList.some(
        (row) =>
          row.paidAmount + 0.005 < row.amount &&
          isPastInstallmentGracePeriod(
            row.dueDate,
            device?.graceDays ?? 0,
            today,
          ),
      );
      const nextUnpaid = updatedList.find(
        (row) => row.paidAmount + 0.005 < row.amount,
      );
      if (nextUnpaid) {
        if (device) {
          await tx
            .update(devicesTable)
            .set({ nextDueDate: nextUnpaid.dueDate })
            .where(eq(devicesTable.id, device.id));
        } else {
          await tx
            .update(otherItemPlansTable)
            .set({ nextDueDate: nextUnpaid.dueDate })
            .where(eq(otherItemPlansTable.id, planId));
        }
      } else if (otherItemPlan) {
        await tx
          .update(otherItemPlansTable)
          .set({ nextDueDate: null })
          .where(eq(otherItemPlansTable.id, otherItemPlan.id));
      }

      let unlockQueued = false;
      let releaseQueued = false;
      if (fullyPaid && device?.agentEnrolled) {
        const [pendingRelease] = await tx
          .select({ id: deviceCommandsTable.id })
          .from(deviceCommandsTable)
          .where(
            and(
              eq(deviceCommandsTable.deviceId, device.id),
              eq(deviceCommandsTable.status, "queued"),
              eq(deviceCommandsTable.action, "release"),
            ),
          )
          .limit(1);
        await tx
          .update(deviceCommandsTable)
          .set({
            status: "failed",
            resultDetails: "Superseded by the final payoff release.",
          })
          .where(
            and(
              eq(deviceCommandsTable.deviceId, device.id),
              eq(deviceCommandsTable.status, "queued"),
              ne(deviceCommandsTable.action, "release"),
            ),
          );
        if (!pendingRelease) {
          await tx.insert(deviceCommandsTable).values({
            deviceId: device.id,
            action: "release",
            previousDeviceStatus: device.status,
            requestedBy: req.adminUserId ?? "system",
          });
        }
        await tx
          .update(devicesTable)
          .set({ status: "Release Queued" })
          .where(eq(devicesTable.id, device.id));
        releaseQueued = true;
      } else if (fullyPaid && device) {
        await tx
          .update(devicesTable)
          .set({ status: "Released" })
          .where(eq(devicesTable.id, device.id));
        await tx.insert(activityTable).values({
          eventType: "device.released",
          message: `${device.model} was marked released after final payoff.`,
          customerId: installment.customer.id,
          deviceId: device.id,
        });
      } else if (
        device &&
        !hasPastGraceBalance &&
        device.agentEnrolled &&
        (device.status === "Locked" || device.status === "Lock Queued")
      ) {
        await tx.insert(deviceCommandsTable).values({
          deviceId: device.id,
          action: "unlock",
          previousDeviceStatus: device.status,
          requestedBy: req.adminUserId ?? "system",
        });
        await tx
          .update(devicesTable)
          .set({ status: "Unlock Queued" })
          .where(eq(devicesTable.id, device.id));
        unlockQueued = true;
      } else if (
        device &&
        !hasPastGraceBalance &&
        device.agentEnrolled &&
        (device.status === "Active" || device.status === "Grace Period") &&
        nextUnpaid
      ) {
        const nextStatus = isInInstallmentGracePeriod(
          nextUnpaid.dueDate,
          device.graceDays,
          today,
        )
          ? "Grace Period"
          : "Active";
        if (device.status !== nextStatus) {
          await tx
            .update(devicesTable)
            .set({ status: nextStatus })
            .where(eq(devicesTable.id, device.id));
        }
      }

      await tx.insert(activityTable).values({
        eventType: "payment.recorded",
        message: `Payment of ${body.data.amount.toFixed(2)} recorded for ${installment.customer.name}'s ${model}.`,
        customerId: installment.customer.id,
        deviceId: device?.id ?? null,
      });

      return {
        installment: {
          id: updated.id,
          deviceId: device?.id ?? null,
          otherItemPlanId: otherItemPlan?.id ?? null,
          category: device ? "Mobile Phone" as const : "Other Item" as const,
          customerId: installment.customer.id,
          installmentNumber: updated.installmentNumber,
          customerName: installment.customer.name,
          customerPhone: installment.customer.phone,
          model,
          dueDate: updated.dueDate,
          amount: updated.amount,
          paidAmount: updated.paidAmount,
          status: isPaid
            ? "Paid"
              : updated.dueDate < today
              ? "Overdue"
              : "Due",
          paidAt: updated.paidAt,
        },
        customerName: installment.customer.name,
        customerEmail: installment.customer.email,
        customerPhone: installment.customer.phone,
        model,
        imei: device?.imei ?? null,
        recordedAmount: body.data.amount,
        reference: body.data.reference ?? "—",
        paymentMethod: body.data.method,
        installmentCount: updatedList.length,
        paidInstallmentCount: updatedList.filter(
          (row) => row.paidAmount + 0.005 >= row.amount,
        ).length,
        remainingInstallmentCount: updatedList.filter(
          (row) => row.paidAmount + 0.005 < row.amount,
        ).length,
        remainingBalance: updatedList.reduce(
          (sum, row) => sum + Math.max(0, row.amount - row.paidAmount),
          0,
        ),
        nextInstallmentNumber: nextUnpaid?.installmentNumber ?? null,
        nextInstallmentDueDate: nextUnpaid?.dueDate ?? null,
        nextInstallmentBalance: nextUnpaid
          ? Math.max(0, nextUnpaid.amount - nextUnpaid.paidAmount)
          : null,
        upcomingInstallments: updatedList
          .filter((row) => row.paidAmount + 0.005 < row.amount)
          .slice(0, 3)
          .map(
            (row) =>
              `#${row.installmentNumber} · Rs ${Math.max(0, row.amount - row.paidAmount).toFixed(2)} · due ${row.dueDate}`,
          ),
        unlockQueued,
        releaseQueued,
        fullyPaid,
        agentEnrolled: Boolean(device?.agentEnrolled),
      };
    });

    if ("error" in outcome) {
      const statusCode = outcome.error === "Installment not found." ? 404 : 409;
      res.status(statusCode).json({ error: outcome.error });
      return;
    }

    const response = RecordPaymentResponse.parse({
      installment: outcome.installment,
      recordedAmount: outcome.recordedAmount,
      unlockQueued: outcome.unlockQueued,
      releaseQueued: outcome.releaseQueued,
      fullyPaid: outcome.fullyPaid,
    });
    const values = {
      customer_name: outcome.customerName,
      customer_phone: outcome.customerPhone,
      device_model: outcome.model,
      amount: `Rs ${outcome.recordedAmount.toFixed(2)}`,
      payment_reference: outcome.reference,
      payment_method: outcome.paymentMethod,
      installment_number: String(outcome.installment.installmentNumber),
      installment_count: String(outcome.installmentCount),
      installment_label: `#${outcome.installment.installmentNumber} of ${outcome.installmentCount}`,
      installment_progress: `${outcome.paidInstallmentCount} of ${outcome.installmentCount} paid`,
      remaining_installments: String(outcome.remainingInstallmentCount),
      remaining_balance: `Rs ${outcome.remainingBalance.toFixed(2)}`,
      next_installment_amount:
        outcome.nextInstallmentBalance === null
          ? "No further installment — plan paid off"
          : `#${outcome.nextInstallmentNumber} · Rs ${outcome.nextInstallmentBalance.toFixed(2)}`,
      next_installment_due_date:
        outcome.nextInstallmentDueDate ?? "No further due date",
      upcoming_installments: outcome.upcomingInstallments.length
        ? outcome.upcomingInstallments.join("\n")
        : "No upcoming installments — plan paid off",
    };
    await sendIfConfigured(
      "customer_payment_received",
      outcome.customerEmail,
      values,
    );
    const adminEmail = getAdminNotificationEmail();
    if (adminEmail) {
      await sendIfConfigured("admin_payment_received", adminEmail, values);
    }
    if (outcome.fullyPaid && !outcome.agentEnrolled && outcome.imei) {
      const releasedAt = getTodayCalendarDate();
      await sendIfConfigured(
        "customer_phone_released",
        outcome.customerEmail,
        {
          customer_name: outcome.customerName,
          device_model: outcome.model,
          release_date: releasedAt,
          shop_name: getShopDisplayName(),
          shop_email: process.env.SHOP_EMAIL ?? "",
        },
      );
      if (adminEmail) {
        await sendIfConfigured("admin_phone_released", adminEmail, {
          customer_name: outcome.customerName,
          device_model: outcome.model,
          release_date: releasedAt,
        });
      }
    }

    req.log.info(
      {
        installmentId: outcome.installment.id,
        unlockQueued: outcome.unlockQueued,
        fullyPaid: outcome.fullyPaid,
      },
      "Payment recorded",
    );
    res.status(201).json(response);
  },
);

export default router;
