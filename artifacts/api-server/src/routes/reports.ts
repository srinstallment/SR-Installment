import { Router, type IRouter } from "express";
import {
  and,
  asc,
  count,
  eq,
  gte,
  isNull,
  lte,
  ne,
  sql,
} from "drizzle-orm";
import {
  GetReportSummaryQueryParams,
  GetReportSummaryResponse,
} from "@workspace/api-zod";
import {
  customersTable,
  db,
  devicesTable,
  installmentsTable,
  otherItemPlansTable,
  paymentsTable,
} from "@workspace/db";
import { getTodayCalendarDate } from "../lib/security";

const router: IRouter = Router();
const startOfDay = (value: Date) =>
  new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
const endOfDay = (value: Date) =>
  new Date(startOfDay(value).getTime() + 24 * 60 * 60 * 1000 - 1);
const toDateString = (value: Date | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

router.patch("/reports/portfolio-plans/:planId/markup", async (req, res): Promise<void> => {
  const planId = typeof req.params.planId === "string" ? req.params.planId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(planId)) {
    res.status(400).json({ error: "A valid plan ID is required." });
    return;
  }
  const body: { profitPercent?: unknown } = req.body && typeof req.body === "object"
    ? req.body as { profitPercent?: unknown }
    : {};
  if (!Object.prototype.hasOwnProperty.call(body, "profitPercent")) {
    res.status(400).json({ error: "Provide a profit markup or null to clear it." });
    return;
  }
  const rawMarkup = body.profitPercent;
  const profitPercent = rawMarkup === null
    ? null
    : typeof rawMarkup === "number" && Number.isFinite(rawMarkup) && rawMarkup >= 0 && rawMarkup <= 1000
      ? rawMarkup
      : undefined;
  if (profitPercent === undefined) {
    res.status(400).json({ error: "Profit markup must be between 0 and 1000, or null." });
    return;
  }

  const [updatedDevice] = await db
    .update(devicesTable)
    .set({ profitPercent })
    .where(eq(devicesTable.id, planId))
    .returning({ profitPercent: devicesTable.profitPercent });
  if (updatedDevice) {
    res.json({ planId, profitPercent: updatedDevice.profitPercent });
    return;
  }

  const [updatedOtherItem] = await db
    .update(otherItemPlansTable)
    .set({ profitPercent })
    .where(eq(otherItemPlansTable.id, planId))
    .returning({ profitPercent: otherItemPlansTable.profitPercent });
  if (updatedOtherItem) {
    res.json({ planId, profitPercent: updatedOtherItem.profitPercent });
    return;
  }
  res.status(404).json({ error: "Plan not found." });
});

router.get("/reports/summary", async (req, res): Promise<void> => {
  const query = GetReportSummaryQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const from = query.data.from;
  const to = query.data.to;
  if (from && to && from.getTime() > to.getTime()) {
    res.status(400).json({ error: "The start date must not be after the end date." });
    return;
  }

  const paymentFilters = [
    isNull(paymentsTable.voidedAt),
    from ? gte(paymentsTable.paidAt, startOfDay(from)) : undefined,
    to ? lte(paymentsTable.paidAt, endOfDay(to)) : undefined,
  ];
  const [collections] = await db
    .select({
      collectedAmount: sql<number>`coalesce(sum(${paymentsTable.amount}), 0)`,
      transactionCount: count(paymentsTable.id),
    })
    .from(paymentsTable)
    .where(and(...paymentFilters));
  const [balances] = await db
    .select({
      outstandingAmount: sql<number>`coalesce(sum(greatest(${installmentsTable.amount} - ${installmentsTable.paidAmount}, 0)), 0)`,
      overdueAmount: sql<number>`coalesce(sum(case when ${installmentsTable.dueDate} < ${getTodayCalendarDate()}::date and ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.amount} - ${installmentsTable.paidAmount} else 0 end), 0)`,
      pendingValue: sql<number>`coalesce(sum(case when ${installmentsTable.dueDate} >= ${getTodayCalendarDate()}::date and ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.amount} - ${installmentsTable.paidAmount} else 0 end), 0)`,
    })
    .from(installmentsTable);
  const [deviceCustomers, otherItemCustomers] = await Promise.all([
    db
      .select({ customerId: devicesTable.customerId })
      .from(devicesTable)
      .groupBy(devicesTable.customerId),
    db
      .select({ customerId: otherItemPlansTable.customerId })
      .from(otherItemPlansTable)
      .groupBy(otherItemPlansTable.customerId),
  ]);
  const activeCustomerCount = new Set([
    ...deviceCustomers.map((row) => row.customerId),
    ...otherItemCustomers.map((row) => row.customerId),
  ]).size;
  const rawPortfolioPlans = await db
    .select({
      deviceId: devicesTable.id,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      model: devicesTable.model,
      total: devicesTable.principal,
      originalPrice: devicesTable.originalPrice,
      advanceAmount: devicesTable.advanceAmount,
      profitPercent: devicesTable.profitPercent,
      dueDate: sql<string | null>`min(case when ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.dueDate} end)`,
      receivedBeforeCap: sql<number>`coalesce(sum(${installmentsTable.paidAmount}), 0)`,
      overdueBalance: sql<number>`coalesce(sum(case when ${installmentsTable.dueDate} < ${getTodayCalendarDate()}::date and ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.amount} - ${installmentsTable.paidAmount} else 0 end), 0)`,
      status: devicesTable.status,
    })
    .from(devicesTable)
    .innerJoin(customersTable, eq(devicesTable.customerId, customersTable.id))
    .leftJoin(installmentsTable, eq(installmentsTable.deviceId, devicesTable.id))
    .groupBy(
      devicesTable.id,
      customersTable.name,
      customersTable.phone,
      devicesTable.model,
      devicesTable.principal,
      devicesTable.originalPrice,
      devicesTable.advanceAmount,
      devicesTable.profitPercent,
      devicesTable.status,
    )
    .orderBy(asc(devicesTable.createdAt));
  const rawOtherItemPlans = await db
    .select({
      deviceId: otherItemPlansTable.id,
      customerName: customersTable.name,
      customerPhone: customersTable.phone,
      model: otherItemPlansTable.itemDescription,
      total: otherItemPlansTable.principal,
      originalPrice: otherItemPlansTable.originalPrice,
      advanceAmount: otherItemPlansTable.advanceAmount,
      profitPercent: otherItemPlansTable.profitPercent,
      dueDate: sql<string | null>`min(case when ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.dueDate} end)`,
      receivedBeforeCap: sql<number>`coalesce(sum(${installmentsTable.paidAmount}), 0)`,
      overdueBalance: sql<number>`coalesce(sum(case when ${installmentsTable.dueDate} < ${getTodayCalendarDate()}::date and ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.amount} - ${installmentsTable.paidAmount} else 0 end), 0)`,
      status: sql<string>`'Active'`,
    })
    .from(otherItemPlansTable)
    .innerJoin(customersTable, eq(otherItemPlansTable.customerId, customersTable.id))
    .leftJoin(installmentsTable, eq(installmentsTable.otherItemPlanId, otherItemPlansTable.id))
    .groupBy(
      otherItemPlansTable.id,
      customersTable.name,
      customersTable.phone,
      otherItemPlansTable.itemDescription,
      otherItemPlansTable.principal,
      otherItemPlansTable.originalPrice,
      otherItemPlansTable.advanceAmount,
      otherItemPlansTable.profitPercent,
    )
    .orderBy(asc(otherItemPlansTable.createdAt));
  let portfolioPurchaseCost = 0;
  let portfolioReceivedAmount = 0;
  let portfolioMarketBalance = 0;
  let portfolioExpectedProfit = 0;
  let portfolioRealizedProfit = 0;
  let missingMarkupCount = 0;
  const portfolioPlans = [...rawPortfolioPlans, ...rawOtherItemPlans].map((row) => {
    const total = Number(row.total || 0);
    const received = Math.min(total, Math.max(0, Number(row.receivedBeforeCap || 0)));
    const outstanding = Math.max(0, total - received);
    const markup = row.profitPercent === null ? null : Number(row.profitPercent);
    if (markup === null) missingMarkupCount += 1;
    const effectiveMarkup = markup ?? 0;
    const estimatedCost = total / (1 + effectiveMarkup / 100);
    const expectedProfit = Math.max(0, total - estimatedCost);
    const realizedProfit = total > 0 ? expectedProfit * (received / total) : 0;
    const status =
      outstanding <= 0
        ? row.status === "Released"
          ? "Released"
          : "Completed"
        : Number(row.overdueBalance || 0) > 0
          ? "Overdue"
          : ["Locked", "Lock Queued"].includes(row.status)
            ? "Locked"
            : row.status === "Pending"
              ? "Pending"
              : row.status === "Grace Period"
                ? "Grace Period"
            : row.status === "Released"
              ? "Released"
              : "Active";
    portfolioPurchaseCost += estimatedCost;
    portfolioReceivedAmount += received;
    portfolioMarketBalance += outstanding;
    portfolioExpectedProfit += expectedProfit;
    portfolioRealizedProfit += realizedProfit;
    return {
      deviceId: row.deviceId,
      customerName: row.customerName,
      customerPhone: row.customerPhone,
      model: row.model,
      originalPrice: Number(row.originalPrice || 0),
      advanceAmount: Number(row.advanceAmount || 0),
      total,
      estimatedCost,
      received,
      outstanding,
      profitPercent: markup,
      expectedProfit,
      realizedProfit,
      nextDueDate: row.dueDate,
      status,
    };
  });

  res.json(
    GetReportSummaryResponse.parse({
      collectedAmount: Number(collections?.collectedAmount ?? 0),
      transactionCount: collections?.transactionCount ?? 0,
      activeCustomerCount,
      outstandingAmount: Number(balances?.outstandingAmount ?? 0),
      overdueAmount: Number(balances?.overdueAmount ?? 0),
      pendingValue: Number(balances?.pendingValue ?? 0),
      portfolioPurchaseCost,
      portfolioReceivedAmount,
      portfolioMarketBalance,
      portfolioExpectedProfit,
      portfolioRealizedProfit,
      missingMarkupCount,
      portfolioPlans,
      periodFrom: toDateString(from),
      periodTo: toDateString(to),
    }),
  );
});

export default router;
