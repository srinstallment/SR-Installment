import { Router, type IRouter } from "express";
import { asc, eq } from "drizzle-orm";
import {
  CreateOtherItemPlanBody,
  CreateOtherItemPlanResponse,
  ListOtherItemPlansResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  customersTable,
  db,
  installmentsTable,
  otherItemPlansTable,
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
  const amounts = scheduleAmounts(
    body.data.principal,
    body.data.installmentCount,
    body.data.monthlyAmount,
  );
  if (!amounts) {
    res.status(400).json({
      error: "The monthly amount must leave a positive final installment and match the total when there is only one installment.",
    });
    return;
  }

  const created = await db.transaction(async (tx) => {
    const [plan] = await tx
      .insert(otherItemPlansTable)
      .values({
        customerId: body.data.customerId,
        itemDescription: body.data.itemDescription.trim(),
        serialNumber: body.data.serialNumber?.trim() || null,
        principal: body.data.principal,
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
    await tx.insert(activityTable).values({
      eventType: "installment.created",
      message: `${plan.itemDescription} installment plan created for the customer.`,
      customerId: plan.customerId,
    });
    return plan;
  });

  const [view] = await db
    .select({
      id: otherItemPlansTable.id,
      customerId: otherItemPlansTable.customerId,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      itemDescription: otherItemPlansTable.itemDescription,
      serialNumber: otherItemPlansTable.serialNumber,
      principal: otherItemPlansTable.principal,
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
