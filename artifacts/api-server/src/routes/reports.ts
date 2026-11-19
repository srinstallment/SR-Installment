import { Router, type IRouter } from "express";
import { and, count, gte, isNull, lte, ne, sql } from "drizzle-orm";
import {
  GetReportSummaryQueryParams,
  GetReportSummaryResponse,
} from "@workspace/api-zod";
import {
  db,
  devicesTable,
  installmentsTable,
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
  const [activeCustomers] = await db
    .select({ value: count(sql`distinct ${devicesTable.customerId}`) })
    .from(devicesTable)
    .where(ne(devicesTable.status, "Released"));

  res.json(
    GetReportSummaryResponse.parse({
      collectedAmount: Number(collections?.collectedAmount ?? 0),
      transactionCount: collections?.transactionCount ?? 0,
      activeCustomerCount: activeCustomers?.value ?? 0,
      outstandingAmount: Number(balances?.outstandingAmount ?? 0),
      overdueAmount: Number(balances?.overdueAmount ?? 0),
      pendingValue: Number(balances?.pendingValue ?? 0),
      periodFrom: toDateString(from),
      periodTo: toDateString(to),
    }),
  );
});

export default router;
