import { Router, type IRouter } from "express";
import { and, asc, eq, ilike, isNull, lt, or, sql } from "drizzle-orm";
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
  paymentsTable,
} from "@workspace/db";
import { sendIfConfigured } from "../lib/emailDelivery";
import { getAdminNotificationEmail } from "../lib/adminSession";
import { getTodayCalendarDate } from "../lib/security";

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
      installmentNumber: installmentsTable.installmentNumber,
      customerName: customersTable.name,
      model: devicesTable.model,
      dueDate: installmentsTable.dueDate,
      amount: installmentsTable.amount,
      paidAmount: installmentsTable.paidAmount,
      paidAt: installmentsTable.paidAt,
    })
    .from(installmentsTable)
    .innerJoin(devicesTable, eq(installmentsTable.deviceId, devicesTable.id))
    .innerJoin(customersTable, eq(devicesTable.customerId, customersTable.id))
    .where(
      and(
        term
          ? or(
              ilike(customersTable.name, `%${term}%`),
              ilike(customersTable.phone, `%${term}%`),
              ilike(devicesTable.model, `%${term}%`),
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
          customer: customersTable,
        })
        .from(installmentsTable)
        .innerJoin(devicesTable, eq(installmentsTable.deviceId, devicesTable.id))
        .innerJoin(customersTable, eq(devicesTable.customerId, customersTable.id))
        .where(eq(installmentsTable.id, params.data.installmentId))
        .limit(1);
      if (!installment) return { error: "Installment not found." as const };

      const current = installment.installment;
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
        .where(eq(installmentsTable.deviceId, installment.device.id))
        .orderBy(asc(installmentsTable.installmentNumber));
      const updatedList = allInstallments.map((row) =>
        row.id === updated.id ? updated : row,
      );
      const fullyPaid = updatedList.every(
        (row) => row.paidAmount + 0.005 >= row.amount,
      );
      const hasOverdueBalance = updatedList.some(
        (row) =>
        row.dueDate < today &&
          row.paidAmount + 0.005 < row.amount,
      );
      const nextUnpaid = updatedList.find(
        (row) => row.paidAmount + 0.005 < row.amount,
      );
      if (nextUnpaid) {
        await tx
          .update(devicesTable)
          .set({ nextDueDate: nextUnpaid.dueDate })
          .where(eq(devicesTable.id, installment.device.id));
      }

      let unlockQueued = false;
      let releaseQueued = false;
      if (fullyPaid && installment.device.agentEnrolled) {
        await tx.insert(deviceCommandsTable).values({
          deviceId: installment.device.id,
          action: "release",
          previousDeviceStatus: installment.device.status,
          requestedBy: req.adminUserId ?? "system",
        });
        await tx
          .update(devicesTable)
          .set({ status: "Release Queued" })
          .where(eq(devicesTable.id, installment.device.id));
        releaseQueued = true;
      } else if (fullyPaid) {
        await tx
          .update(devicesTable)
          .set({ status: "Released" })
          .where(eq(devicesTable.id, installment.device.id));
        await tx.insert(activityTable).values({
          eventType: "device.released",
          message: `${installment.device.model} was marked released after final payoff.`,
          customerId: installment.customer.id,
          deviceId: installment.device.id,
        });
      } else if (
        !hasOverdueBalance &&
        installment.device.agentEnrolled &&
        (installment.device.status === "Locked" ||
          installment.device.status === "Lock Queued")
      ) {
        await tx.insert(deviceCommandsTable).values({
          deviceId: installment.device.id,
          action: "unlock",
          previousDeviceStatus: installment.device.status,
          requestedBy: req.adminUserId ?? "system",
        });
        await tx
          .update(devicesTable)
          .set({ status: "Unlock Queued" })
          .where(eq(devicesTable.id, installment.device.id));
        unlockQueued = true;
      }

      await tx.insert(activityTable).values({
        eventType: "payment.recorded",
        message: `Payment of ${body.data.amount.toFixed(2)} recorded for ${installment.customer.name}'s ${installment.device.model}.`,
        customerId: installment.customer.id,
        deviceId: installment.device.id,
      });

      return {
        installment: {
          id: updated.id,
          deviceId: installment.device.id,
          installmentNumber: updated.installmentNumber,
          customerName: installment.customer.name,
          model: installment.device.model,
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
        model: installment.device.model,
        imei: installment.device.imei,
        recordedAmount: body.data.amount,
        reference: body.data.reference ?? "—",
        unlockQueued,
        releaseQueued,
        fullyPaid,
        agentEnrolled: installment.device.agentEnrolled,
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
      installment_count: String(outcome.installment.installmentNumber),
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
    if (outcome.fullyPaid && !outcome.agentEnrolled) {
      const releasedAt = getTodayCalendarDate();
      await sendIfConfigured(
        "customer_phone_released",
        outcome.customerEmail,
        {
          customer_name: outcome.customerName,
          device_model: outcome.model,
          release_date: releasedAt,
          shop_name: process.env.SHOP_NAME ?? "InstaShop Business Suite",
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
