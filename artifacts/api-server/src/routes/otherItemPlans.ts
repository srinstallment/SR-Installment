import { Router, type IRouter } from "express";
import { and, asc, eq, or, sql } from "drizzle-orm";
import {
  CreateOtherItemPlanBody,
  CreateOtherItemPlanResponse,
  ListOtherItemPlansResponse,
  UpdateDeviceScheduleBody,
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
import { calculateFinancedAmounts, cleanPlanName, normalizePlanCnic } from "../lib/finance";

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
      guarantorName: otherItemPlansTable.guarantorName,
      guarantorFatherName: otherItemPlansTable.guarantorFatherName,
      guarantorCnic: otherItemPlansTable.guarantorCnic,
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

router.patch("/other-item-plans/:planId", async (req, res): Promise<void> => {
  const planId = typeof req.params.planId === "string" ? req.params.planId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(planId)) {
    res.status(400).json({ error: "A valid plan ID is required." });
    return;
  }
  const body = UpdateDeviceScheduleBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (
    body.data.nextDueDate === undefined && body.data.startDate === undefined &&
    body.data.principal === undefined && body.data.monthlyAmount === undefined &&
    body.data.installmentCount === undefined && body.data.graceDays === undefined &&
    body.data.profitPercent === undefined && body.data.planNotes === undefined
  ) {
    res.status(400).json({ error: "Provide a schedule, markup, or plan-notes change." });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM other_item_plans WHERE id = ${planId} FOR UPDATE`);
    const [current] = await tx
      .select()
      .from(otherItemPlansTable)
      .where(eq(otherItemPlansTable.id, planId))
      .limit(1);
    if (!current) return { status: 404 as const, error: "Plan not found." };

    await tx.execute(sql`SELECT id FROM installments WHERE other_item_plan_id = ${current.id} FOR UPDATE`);
    const schedule = await tx
      .select()
      .from(installmentsTable)
      .where(eq(installmentsTable.otherItemPlanId, current.id))
      .orderBy(asc(installmentsTable.installmentNumber));
    const firstUnpaid = schedule.find((installment) => installment.paidAmount + 0.005 < installment.amount);
    const currentPlanNextDue = current.nextDueDate ? toCalendarDate(current.nextDueDate) : toCalendarDate(current.startDate);
    const nextDueDate = body.data.nextDueDate ? toCalendarDate(body.data.nextDueDate) : currentPlanNextDue;
    const currentScheduleNextDue = firstUnpaid ? toCalendarDate(firstUnpaid.dueDate) : currentPlanNextDue;
    const nextDueDateChanged = body.data.nextDueDate !== undefined && nextDueDate !== currentScheduleNextDue;
    const graceDaysChanged = body.data.graceDays !== undefined && body.data.graceDays !== current.graceDays;
    const fullyPaid = schedule.length > 0 && schedule.every((installment) => installment.amount - installment.paidAmount <= 0.005);
    if (fullyPaid && (nextDueDateChanged || graceDaysChanged)) {
      return { status: 409 as const, error: "Cannot modify the repayment schedule for a fully paid plan." };
    }

    const [paymentHistory] = await tx
      .select({ id: paymentsTable.id })
      .from(paymentsTable)
      .innerJoin(installmentsTable, eq(paymentsTable.installmentId, installmentsTable.id))
      .where(eq(installmentsTable.otherItemPlanId, current.id))
      .limit(1);
    const hasPaymentHistory = Boolean(paymentHistory) || schedule.some((installment) => installment.paidAmount > 0);
    const startDate = body.data.startDate ? toCalendarDate(body.data.startDate) : toCalendarDate(current.startDate);
    const principal = body.data.principal ?? Number(current.principal);
    const installmentCount = body.data.installmentCount ?? current.installmentCount;
    const principalChanged = Math.round(principal * 100) !== Math.round(Number(current.principal) * 100);
    const installmentCountChanged = installmentCount !== current.installmentCount;
    const monthlyAmountChanged = body.data.monthlyAmount !== undefined && (
      schedule[0] === undefined ||
      Math.round(body.data.monthlyAmount * 100) !== Math.round(Number(schedule[0].amount) * 100)
    );
    const startDateChanged = startDate !== toCalendarDate(current.startDate);
    const rebuildSchedule = principalChanged || installmentCountChanged || monthlyAmountChanged;
    const changesPlanTerms = rebuildSchedule || startDateChanged;
    if (changesPlanTerms && hasPaymentHistory) {
      return { status: 409 as const, error: "Plan start, amount, and installment terms cannot change after an installment payment has been recorded." };
    }
    if (nextDueDate < startDate) {
      return { status: 400 as const, error: "The next due date must be on or after the plan start date." };
    }

    const amounts = rebuildSchedule ? scheduleAmounts(principal, installmentCount, body.data.monthlyAmount) : null;
    if (rebuildSchedule && !amounts) {
      return { status: 400 as const, error: "The monthly amount must leave a positive final installment and match the total for a one-installment plan." };
    }
    if (rebuildSchedule) {
      await tx.delete(installmentsTable).where(eq(installmentsTable.otherItemPlanId, current.id));
      await tx.insert(installmentsTable).values((amounts ?? []).map((amount, index) => ({
        otherItemPlanId: current.id,
        installmentNumber: index + 1,
        dueDate: addMonths(nextDueDate, index),
        amount,
      })));
    } else if (nextDueDateChanged) {
      const unpaid = schedule.filter((installment) => installment.paidAmount + 0.005 < installment.amount);
      for (const [index, installment] of unpaid.entries()) {
        await tx.update(installmentsTable)
          .set({ dueDate: addMonths(nextDueDate, index) })
          .where(eq(installmentsTable.id, installment.id));
      }
    }

    await tx.update(otherItemPlansTable)
      .set({
        ...((nextDueDateChanged || rebuildSchedule) ? { nextDueDate } : {}),
        ...(body.data.startDate !== undefined ? { startDate } : {}),
        ...(body.data.principal !== undefined ? { principal, originalPrice: Number((principal + Number(current.advanceAmount)).toFixed(2)) } : {}),
        ...(body.data.installmentCount !== undefined ? { installmentCount } : {}),
        ...(body.data.graceDays !== undefined ? { graceDays: body.data.graceDays } : {}),
        ...(body.data.profitPercent !== undefined ? { profitPercent: body.data.profitPercent } : {}),
        ...(body.data.planNotes !== undefined ? { planNotes: body.data.planNotes?.trim() || null } : {}),
      })
      .where(eq(otherItemPlansTable.id, current.id));
    await tx.insert(activityTable).values({
      eventType: "other_item.schedule_updated",
      message: "Schedule updated for " + current.itemDescription + ".",
      customerId: current.customerId,
    });
    return { status: 204 as const };
  });
  if (outcome.status !== 204) {
    res.status(outcome.status).json({ error: "error" in outcome ? outcome.error : "Plan update failed." });
    return;
  }
  res.status(204).end();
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
  const guarantorName = cleanPlanName(body.data.guarantorName);
  const guarantorFatherName = cleanPlanName(body.data.guarantorFatherName);
  const guarantorCnic = normalizePlanCnic(body.data.guarantorCnic);
  if (guarantorName.length < 2 || guarantorFatherName.length < 2 || !guarantorCnic) {
    res.status(400).json({ error: "Enter the guarantor's full name, father name, and a valid 13-digit CNIC." });
    return;
  }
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
        guarantorName,
        guarantorFatherName,
        guarantorCnic,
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
      guarantorName: otherItemPlansTable.guarantorName,
      guarantorFatherName: otherItemPlansTable.guarantorFatherName,
      guarantorCnic: otherItemPlansTable.guarantorCnic,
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
