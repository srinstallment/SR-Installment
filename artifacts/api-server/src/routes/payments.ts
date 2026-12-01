import { Router, type IRouter } from "express";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  isNull,
  isNotNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import {
  ListPaymentsQueryParams,
  ListPaymentsResponse,
  UpdatePaymentBody,
  UpdatePaymentParams,
  UpdatePaymentResponse,
  VoidPaymentParams,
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
import { getTodayCalendarDate } from "../lib/security";

const router: IRouter = Router();

function toPaymentRecord(row: {
  id: string;
  installmentId: string | null;
  deviceId: string | null;
  otherItemPlanId: string | null;
  paymentType: "Installment" | "Advance";
  category: "Mobile Phone" | "Other Item";
  installmentNumber: number | null;
  customerName: string;
  customerPhone: string;
  model: string;
  dueDate: string | null;
  installmentAmount: number | null;
  amount: number;
  method: string;
  reference: string | null;
  notes: string;
  recordedBy: string;
  paidAt: Date;
  voidedAt: Date | null;
}) {
  return row;
}

router.get("/payments", async (req, res): Promise<void> => {
  const query = ListPaymentsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const term = query.data.search?.trim();
  const rows = await db
    .select({
      id: paymentsTable.id,
      installmentId: installmentsTable.id,
      deviceId: sql<string | null>`coalesce(${paymentsTable.deviceId}, ${devicesTable.id})`,
      otherItemPlanId: sql<string | null>`coalesce(${paymentsTable.otherItemPlanId}, ${otherItemPlansTable.id})`,
      paymentType: sql<"Installment" | "Advance">`case when ${paymentsTable.installmentId} is null then 'Advance' else 'Installment' end`,
      category: sql<"Mobile Phone" | "Other Item">`case when ${devicesTable.id} is not null then 'Mobile Phone' else 'Other Item' end`,
      installmentNumber: installmentsTable.installmentNumber,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      model: sql<string>`coalesce(${devicesTable.model}, ${otherItemPlansTable.itemDescription})`,
      dueDate: installmentsTable.dueDate,
      installmentAmount: installmentsTable.amount,
      amount: paymentsTable.amount,
      method: paymentsTable.method,
      reference: paymentsTable.reference,
      notes: paymentsTable.notes,
      recordedBy: paymentsTable.recordedBy,
      paidAt: paymentsTable.paidAt,
      voidedAt: paymentsTable.voidedAt,
    })
    .from(paymentsTable)
    .leftJoin(installmentsTable, eq(paymentsTable.installmentId, installmentsTable.id))
    .leftJoin(
      devicesTable,
      eq(
        devicesTable.id,
        sql`coalesce(${paymentsTable.deviceId}, ${installmentsTable.deviceId})`,
      ),
    )
    .leftJoin(
      otherItemPlansTable,
      eq(
        otherItemPlansTable.id,
        sql`coalesce(${paymentsTable.otherItemPlanId}, ${installmentsTable.otherItemPlanId})`,
      ),
    )
    .innerJoin(
      customersTable,
      eq(customersTable.id, sql`coalesce(${devicesTable.customerId}, ${otherItemPlansTable.customerId})`),
    )
    .where(
      and(
        query.data.method
          ? eq(paymentsTable.method, query.data.method)
          : undefined,
        query.data.from
          ? gte(paymentsTable.paidAt, query.data.from)
          : undefined,
        query.data.to
          ? lte(
              paymentsTable.paidAt,
              new Date(query.data.to.getTime() + 24 * 60 * 60 * 1000 - 1),
            )
          : undefined,
        query.data.status === "Active"
          ? isNull(paymentsTable.voidedAt)
          : undefined,
        query.data.status === "Voided"
          ? isNotNull(paymentsTable.voidedAt)
          : undefined,
        term
          ? or(
              ilike(customersTable.name, `%${term}%`),
              ilike(customersTable.phone, `%${term}%`),
              ilike(sql<string>`coalesce(${devicesTable.model}, ${otherItemPlansTable.itemDescription})`, `%${term}%`),
              ilike(paymentsTable.reference, `%${term}%`),
            )
          : undefined,
      ),
    )
    .orderBy(desc(paymentsTable.paidAt), asc(customersTable.name));
  res.json(ListPaymentsResponse.parse(rows.map(toPaymentRecord)));
});

async function refreshInstallmentTotals(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  installmentId: string,
  deviceId: string | null,
  otherItemPlanId: string | null,
  customerId: string,
) {
  const [installment] = await tx
    .select()
    .from(installmentsTable)
    .where(eq(installmentsTable.id, installmentId))
    .limit(1);
  if (!installment) throw new Error("Installment not found.");

  const [paymentTotals] = await tx
    .select({
      amount: sql<number>`coalesce(sum(${paymentsTable.amount}), 0)`,
      latestPaidAt: sql<Date | null>`max(${paymentsTable.paidAt})`.mapWith(
        paymentsTable.paidAt,
      ),
    })
    .from(paymentsTable)
    .where(
      and(
        eq(paymentsTable.installmentId, installmentId),
        isNull(paymentsTable.voidedAt),
      ),
    );
  const paidAmount = Number(paymentTotals?.amount ?? 0);
  const fullyPaid = paidAmount + 0.005 >= installment.amount;
  const [updated] = await tx
    .update(installmentsTable)
    .set({
      paidAmount: fullyPaid ? installment.amount : paidAmount,
      status: fullyPaid ? "Paid" : "Due",
      paidAt: fullyPaid ? paymentTotals?.latestPaidAt ?? new Date() : null,
    })
    .where(eq(installmentsTable.id, installmentId))
    .returning();

  if (!deviceId) {
    if (!otherItemPlanId) return updated;
    const schedule = await tx
      .select()
      .from(installmentsTable)
      .where(eq(installmentsTable.otherItemPlanId, otherItemPlanId))
      .orderBy(asc(installmentsTable.installmentNumber));
    const nextUnpaid = schedule.find((row) => row.paidAmount + 0.005 < row.amount);
    await tx
      .update(otherItemPlansTable)
      .set({ nextDueDate: nextUnpaid?.dueDate ?? null })
      .where(eq(otherItemPlansTable.id, otherItemPlanId));
    return updated;
  }
  const [device] = await tx
    .select()
    .from(devicesTable)
    .where(eq(devicesTable.id, deviceId))
    .limit(1);
  if (!device) return;
  const schedule = await tx
    .select()
    .from(installmentsTable)
    .where(eq(installmentsTable.deviceId, deviceId))
    .orderBy(asc(installmentsTable.installmentNumber));
  const today = getTodayCalendarDate();
  const complete = schedule.every((row) => row.paidAmount + 0.005 >= row.amount);
  const overdue = schedule.some(
    (row) => row.dueDate < today && row.paidAmount + 0.005 < row.amount,
  );
  const nextUnpaid = schedule.find((row) => row.paidAmount + 0.005 < row.amount);
  if (nextUnpaid) {
    await tx
      .update(devicesTable)
      .set({ nextDueDate: nextUnpaid.dueDate })
      .where(eq(devicesTable.id, deviceId));
  }

  if (complete && device.status !== "Released") {
    if (device.agentEnrolled) {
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
          deviceId,
          action: "release",
          previousDeviceStatus: device.status,
          requestedBy: "admin",
        });
      }
      await tx
        .update(devicesTable)
        .set({ status: "Release Queued" })
        .where(eq(devicesTable.id, deviceId));
    } else {
      await tx
        .update(devicesTable)
        .set({ status: "Released" })
        .where(eq(devicesTable.id, deviceId));
    }
    await tx.insert(activityTable).values({
      eventType: "device.released",
      message: `${device.model} was released after its final payment correction.`,
      customerId,
      deviceId,
    });
  } else if (
    overdue &&
    device.agentEnrolled &&
    !["Locked", "Lock Queued", "Release Queued"].includes(device.status)
  ) {
    await tx.insert(deviceCommandsTable).values({
      deviceId,
      action: "lock",
      previousDeviceStatus: device.status,
      requestedBy: "admin",
    });
    await tx
      .update(devicesTable)
      .set({ status: "Lock Queued" })
      .where(eq(devicesTable.id, deviceId));
  } else if (
    !overdue &&
    device.agentEnrolled &&
    ["Locked", "Lock Queued"].includes(device.status)
  ) {
    await tx.insert(deviceCommandsTable).values({
      deviceId,
      action: "unlock",
      previousDeviceStatus: device.status,
      requestedBy: "admin",
    });
    await tx
      .update(devicesTable)
      .set({ status: "Unlock Queued" })
      .where(eq(devicesTable.id, deviceId));
  }

  return updated;
}

router.patch("/payments/:paymentId", async (req, res): Promise<void> => {
  const params = UpdatePaymentParams.safeParse(req.params);
  const body = UpdatePaymentBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({
      error: params.error?.message ?? body.error?.message ?? "Invalid request.",
    });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM payments WHERE id = ${params.data.paymentId} FOR UPDATE`,
    );
    const [existing] = await tx
      .select({
        payment: paymentsTable,
        installment: installmentsTable,
        device: devicesTable,
        otherItemPlan: otherItemPlansTable,
        customer: customersTable,
      })
      .from(paymentsTable)
      .leftJoin(installmentsTable, eq(paymentsTable.installmentId, installmentsTable.id))
      .leftJoin(
        devicesTable,
        eq(
          devicesTable.id,
          sql`coalesce(${paymentsTable.deviceId}, ${installmentsTable.deviceId})`,
        ),
      )
      .leftJoin(
        otherItemPlansTable,
        eq(
          otherItemPlansTable.id,
          sql`coalesce(${paymentsTable.otherItemPlanId}, ${installmentsTable.otherItemPlanId})`,
        ),
      )
      .innerJoin(
        customersTable,
        eq(customersTable.id, sql`coalesce(${devicesTable.customerId}, ${otherItemPlansTable.customerId})`),
      )
      .where(eq(paymentsTable.id, params.data.paymentId))
      .limit(1);
    if (!existing) return { error: "Payment not found." as const };
    if (existing.payment.voidedAt) return { error: "A voided payment cannot be edited." as const };
    if (!existing.installment) {
      return {
        error:
          "Advance payments are fixed with the installment plan and cannot be edited separately." as const,
      };
    }
    if (existing.device && ["Released", "Release Queued"].includes(existing.device.status)) {
      return { error: "Payments cannot be changed after device release has started." as const };
    }

    if (existing.installment) {
      await tx.execute(
        sql`SELECT id FROM installments WHERE id = ${existing.installment.id} FOR UPDATE`,
      );
      const [otherTotals] = await tx
        .select({
          amount: sql<number>`coalesce(sum(${paymentsTable.amount}), 0)`,
        })
        .from(paymentsTable)
        .where(
          and(
            eq(paymentsTable.installmentId, existing.installment.id),
            isNull(paymentsTable.voidedAt),
            ne(paymentsTable.id, existing.payment.id),
          ),
        );
      const available = Number(
        (existing.installment.amount - Number(otherTotals?.amount ?? 0)).toFixed(2),
      );
      if (body.data.amount > available + 0.005) {
        return {
          error: `Payment exceeds the remaining installment balance (${available.toFixed(2)}).` as const,
        };
      }
    }
    const [payment] = await tx
      .update(paymentsTable)
      .set({
        amount: body.data.amount,
        method: body.data.method,
        reference: body.data.reference?.trim() || null,
        notes: body.data.notes.trim(),
        ...(body.data.paidAt
          ? {
              paidAt: new Date(
                `${body.data.paidAt.toISOString().slice(0, 10)}T12:00:00.000Z`,
              ),
            }
          : {}),
      })
      .where(eq(paymentsTable.id, existing.payment.id))
      .returning();
    if (existing.installment) {
      await refreshInstallmentTotals(
        tx,
        existing.installment.id,
        existing.device?.id ?? null,
        existing.otherItemPlan?.id ?? null,
        existing.customer.id,
      );
    }
    const model = existing.device?.model ?? existing.otherItemPlan?.itemDescription ?? "item";
    await tx.insert(activityTable).values({
      eventType: "payment.updated",
      message: `Payment record corrected for ${existing.customer.name}'s ${model}.`,
      customerId: existing.customer.id,
      deviceId: existing.device?.id ?? null,
    });

    return {
      id: payment.id,
      installmentId: existing.installment?.id ?? null,
      deviceId: existing.device?.id ?? null,
      otherItemPlanId: existing.otherItemPlan?.id ?? null,
      paymentType: existing.installment ? "Installment" as const : "Advance" as const,
      category: existing.device ? "Mobile Phone" as const : "Other Item" as const,
      installmentNumber: existing.installment?.installmentNumber ?? null,
      customerName: existing.customer.name,
      customerPhone: existing.customer.phone,
      model,
      dueDate: existing.installment?.dueDate ?? null,
      installmentAmount: existing.installment?.amount ?? null,
      amount: payment.amount,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      recordedBy: payment.recordedBy,
      paidAt: payment.paidAt,
      voidedAt: payment.voidedAt,
    };
  });
  if ("error" in outcome) {
    res.status(outcome.error === "Payment not found." ? 404 : 409).json({
      error: outcome.error,
    });
    return;
  }
  req.log.info({ paymentId: params.data.paymentId }, "Payment corrected");
  res.json(UpdatePaymentResponse.parse(outcome));
});

router.delete("/payments/:paymentId", async (req, res): Promise<void> => {
  const params = VoidPaymentParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const outcome = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM payments WHERE id = ${params.data.paymentId} FOR UPDATE`,
    );
    const [existing] = await tx
      .select({
        payment: paymentsTable,
        installment: installmentsTable,
        device: devicesTable,
        otherItemPlan: otherItemPlansTable,
        customer: customersTable,
      })
      .from(paymentsTable)
      .leftJoin(installmentsTable, eq(paymentsTable.installmentId, installmentsTable.id))
      .leftJoin(
        devicesTable,
        eq(
          devicesTable.id,
          sql`coalesce(${paymentsTable.deviceId}, ${installmentsTable.deviceId})`,
        ),
      )
      .leftJoin(
        otherItemPlansTable,
        eq(
          otherItemPlansTable.id,
          sql`coalesce(${paymentsTable.otherItemPlanId}, ${installmentsTable.otherItemPlanId})`,
        ),
      )
      .innerJoin(
        customersTable,
        eq(customersTable.id, sql`coalesce(${devicesTable.customerId}, ${otherItemPlansTable.customerId})`),
      )
      .where(eq(paymentsTable.id, params.data.paymentId))
      .limit(1);
    if (!existing) return { error: "Payment not found." as const };
    if (existing.payment.voidedAt) return { error: "Payment is already voided." as const };
    if (!existing.installment) {
      return {
        error:
          "Advance payments are fixed with the installment plan and cannot be voided separately." as const,
      };
    }
    if (existing.device && ["Released", "Release Queued"].includes(existing.device.status)) {
      return { error: "Payments cannot be voided after device release has started." as const };
    }
    await tx
      .update(paymentsTable)
      .set({ voidedAt: new Date() })
      .where(eq(paymentsTable.id, existing.payment.id));
    if (existing.installment) {
      await tx.execute(
        sql`SELECT id FROM installments WHERE id = ${existing.installment.id} FOR UPDATE`,
      );
      await refreshInstallmentTotals(
        tx,
        existing.installment.id,
        existing.device?.id ?? null,
        existing.otherItemPlan?.id ?? null,
        existing.customer.id,
      );
    }
    const model = existing.device?.model ?? existing.otherItemPlan?.itemDescription ?? "item";
    await tx.insert(activityTable).values({
      eventType: "payment.voided",
      message: `Payment record voided for ${existing.customer.name}'s ${model}.`,
      customerId: existing.customer.id,
      deviceId: existing.device?.id ?? null,
    });
    return { id: existing.payment.id };
  });
  if ("error" in outcome) {
    res.status(outcome.error === "Payment not found." ? 404 : 409).json({
      error: outcome.error,
    });
    return;
  }
  req.log.info({ paymentId: outcome.id }, "Payment voided");
  res.sendStatus(204);
});

export default router;
