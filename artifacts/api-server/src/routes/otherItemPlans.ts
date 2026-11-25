import { Router, type IRouter } from "express";
import { and, asc, eq, or, sql } from "drizzle-orm";
import {
  CreateOtherItemPlanBody,
  CreateOtherItemPlanResponse,
  ListOtherItemPlansResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  customersTable,
  db,
  devicesTable,
  installmentsTable,
  otherItemPlansTable,
  paymentsTable,
} from "@workspace/db";
import { addMonths, splitMoney } from "../lib/security";

const router: IRouter = Router();

function toCalendarDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

function scheduleAmounts(principal: number, count: number, monthlyAmount?: number): number[] | null {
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

router.get("/other-item-plans", async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: otherItemPlansTable.id,
      customerId: otherItemPlansTable.customerId,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      itemDescription: otherItemPlansTable.itemDescription,
      serialNumber: otherItemPlansTable.serialNumber,
      principal: otherItemPlansTable.principal,
      originalPrice: otherItemPlansTable.originalPrice,
      advanceAmount: otherItemPlansTable.advanceAmount,
      profitPercent: otherItemPlansTable.profitPercent,
      planNotes: otherItemPlansTable.planNotes,
      installmentCount: otherItemPlansTable.installmentCount,
      startDate: otherItemPlansTable.startDate,
      nextDueDate: otherItemPlansTable.nextDueDate,
      graceDays: otherItemPlansTable.graceDays,
      createdAt: otherItemPlansTable.createdAt,
    })
    .from(otherItemPlansTable)
    .innerJoin(customersTable, eq(customersTable.id, otherItemPlansTable.customerId))
    .orderBy(asc(otherItemPlansTable.createdAt));
  res.json(ListOtherItemPlansResponse.parse(rows));
});

router.post("/other-item-plans", async (req, res): Promise<void> => {
  const body = CreateOtherItemPlanBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const [customer] = await db
    .select({ id: customersTable.id })
    .from(customersTable)
    .where(eq(customersTable.id, body.data.customerId))
    .limit(1);
  if (!customer) {
    res.status(404).json({ error: "Customer not found." });
    return;
  }

  const startDate = toCalendarDate(body.data.startDate);
  const firstDueDate = toCalendarDate(body.data.firstDueDate);
  if (firstDueDate < startDate) {
    res.status(400).json({ error: "The first due date must be on or after the plan start date." });
    return;
  }
  const advanceAmount = body.data.advanceAmount ?? 0;
  const originalPrice =
    body.data.originalPrice ?? body.data.principal + advanceAmount;
  const principal = Number((originalPrice - advanceAmount).toFixed(2));
  if (
    principal <= 0 ||
    (body.data.originalPrice !== undefined &&
      Math.round(body.data.principal * 100) !== Math.round(principal * 100))
  ) {
    res.status(400).json({
      error: "The advance must be less than the original price, and the financed balance must equal original price minus advance.",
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
      error: "The monthly amount must leave a positive final installment and match the total when there is only one installment.",
    });
    return;
  }
  const serialNumber = body.data.serialNumber?.trim() || null;
  const normalizedSerial = serialNumber
    ?.toLowerCase()
    .replace(/[\s-]+/g, "");

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from customers where id = ${body.data.customerId} for update`,
    );
    if (normalizedSerial) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`item-serial:${normalizedSerial}`}))`,
      );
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
        return {
          error: "This serial number is already assigned to another financed item.",
        } as const;
      }
    }
    const [activeInstallment] = await tx
      .select({ id: installmentsTable.id })
      .from(installmentsTable)
      .leftJoin(devicesTable, eq(installmentsTable.deviceId, devicesTable.id))
      .leftJoin(
        otherItemPlansTable,
        eq(installmentsTable.otherItemPlanId, otherItemPlansTable.id),
      )
      .where(
        and(
          sql`${installmentsTable.paidAmount} + 0.005 < ${installmentsTable.amount}`,
          or(
            eq(devicesTable.customerId, body.data.customerId),
            eq(otherItemPlansTable.customerId, body.data.customerId),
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
    const [plan] = await tx
      .insert(otherItemPlansTable)
      .values({
        customerId: body.data.customerId,
        itemDescription: body.data.itemDescription.trim(),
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
      })
      .returning();

    await tx.insert(installmentsTable).values(
      amounts.map((amount, index) => ({
        otherItemPlanId: plan.id,
        installmentNumber: index + 1,
        dueDate: addMonths(firstDueDate, index),
        amount,
      })),
    );
    if (advanceAmount > 0) {
      await tx.insert(paymentsTable).values({
        installmentId: null,
        deviceId: null,
        otherItemPlanId: plan.id,
        amount: advanceAmount,
        method: body.data.advancePaymentMethod ?? "Cash",
        reference: null,
        recordedBy: req.adminUserId ?? "admin",
        notes: "Advance received when the plan was created.",
      });
    }
    await tx.insert(activityTable).values({
      eventType: "installment.created",
      message: `${plan.itemDescription} installment plan created for the customer.`,
      customerId: plan.customerId,
    });
    return { plan } as const;
  });
  if ("error" in outcome) {
    res.status(409).json({ error: outcome.error });
    return;
  }
  const { plan: created } = outcome;

  const [view] = await db
    .select({
      id: otherItemPlansTable.id,
      customerId: otherItemPlansTable.customerId,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      itemDescription: otherItemPlansTable.itemDescription,
      serialNumber: otherItemPlansTable.serialNumber,
      principal: otherItemPlansTable.principal,
      originalPrice: otherItemPlansTable.originalPrice,
      advanceAmount: otherItemPlansTable.advanceAmount,
      profitPercent: otherItemPlansTable.profitPercent,
      planNotes: otherItemPlansTable.planNotes,
      installmentCount: otherItemPlansTable.installmentCount,
      startDate: otherItemPlansTable.startDate,
      nextDueDate: otherItemPlansTable.nextDueDate,
      graceDays: otherItemPlansTable.graceDays,
      createdAt: otherItemPlansTable.createdAt,
    })
    .from(otherItemPlansTable)
    .innerJoin(customersTable, eq(customersTable.id, otherItemPlansTable.customerId))
    .where(eq(otherItemPlansTable.id, created.id))
    .limit(1);

  req.log.info({ planId: created.id }, "Other-item installment plan created");
  res.status(201).json(CreateOtherItemPlanResponse.parse(view));
});

export default router;
