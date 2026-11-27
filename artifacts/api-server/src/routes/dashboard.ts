import { Router, type IRouter } from "express";
import { and, asc, count, desc, eq, exists, isNull, sql } from "drizzle-orm";
import {
  GetDashboardResponse,
  ListActivityResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  db,
  devicesTable,
  installmentsTable,
  customersTable,
  paymentsTable,
} from "@workspace/db";
import { getOfflineAlertLevel } from "../lib/offlineWatchdog";

const router: IRouter = Router();

router.get("/dashboard", async (_req, res): Promise<void> => {
  const [{ value: customerCount }] = await db
    .select({ value: count() })
    .from(customersTable);
  const [{ value: deviceCount }] = await db
    .select({ value: count() })
    .from(devicesTable);
  const counts = await db
    .select({ status: devicesTable.status, value: count() })
    .from(devicesTable)
    .groupBy(devicesTable.status);
  const statusCounts = new Map(counts.map((row) => [row.status, row.value]));
  const activeUnpaidDevices = await db
    .select({ lastSyncedAt: devicesTable.lastSeenAt })
    .from(devicesTable)
    .where(
      and(
        eq(devicesTable.status, "Active"),
        eq(devicesTable.agentEnrolled, true),
        exists(
          db
            .select({ id: installmentsTable.id })
            .from(installmentsTable)
            .where(
              and(
                eq(installmentsTable.deviceId, devicesTable.id),
                sql`${installmentsTable.amount} - ${installmentsTable.paidAmount} > 0.005`,
              ),
            ),
        ),
      ),
    );
  const watchdogNow = Date.now();
  const offlineDeviceCount = activeUnpaidDevices.filter(
    ({ lastSyncedAt }) =>
      getOfflineAlertLevel(lastSyncedAt, true, watchdogNow) === "critical",
  ).length;

  const [finance] = await db
    .select({
      outstandingAmount: sql<number>`coalesce(sum(${installmentsTable.amount} - ${installmentsTable.paidAmount}), 0)`,
      overdueAmount: sql<number>`coalesce(sum(case when ${installmentsTable.dueDate} < current_date and ${installmentsTable.paidAmount} < ${installmentsTable.amount} then ${installmentsTable.amount} - ${installmentsTable.paidAmount} else 0 end), 0)`,
    })
    .from(installmentsTable);
  const [collections] = await db
    .select({
      collectedAmount: sql<number>`coalesce(sum(${paymentsTable.amount}), 0)`,
    })
    .from(paymentsTable)
    .where(isNull(paymentsTable.voidedAt));

  const recent = await db
    .select({
      id: activityTable.id,
      eventType: activityTable.eventType,
      message: activityTable.message,
      createdAt: activityTable.createdAt,
      customerName: customersTable.name,
      deviceId: activityTable.deviceId,
    })
    .from(activityTable)
    .leftJoin(customersTable, eq(activityTable.customerId, customersTable.id))
    .orderBy(desc(activityTable.createdAt))
    .limit(8);

  const response = {
    customerCount,
    deviceCount,
    activeCount: statusCounts.get("Active") ?? 0,
    graceCount: statusCounts.get("Grace Period") ?? 0,
    lockedCount:
      (statusCounts.get("Locked") ?? 0) +
      (statusCounts.get("Lock Queued") ?? 0),
    releasedCount: statusCounts.get("Released") ?? 0,
    offlineDeviceCount,
    overdueAmount: Number(finance?.overdueAmount ?? 0),
    collectedAmount: Number(collections?.collectedAmount ?? 0),
    outstandingAmount: Number(finance?.outstandingAmount ?? 0),
    recentActivity: recent,
  };
  res.json(GetDashboardResponse.parse(response));
});

router.get("/activity", async (_req, res): Promise<void> => {
  const events = await db
    .select({
      id: activityTable.id,
      eventType: activityTable.eventType,
      message: activityTable.message,
      createdAt: activityTable.createdAt,
      customerName: customersTable.name,
      deviceId: activityTable.deviceId,
    })
    .from(activityTable)
    .leftJoin(customersTable, eq(activityTable.customerId, customersTable.id))
    .orderBy(desc(activityTable.createdAt))
    .limit(100);
  res.json(ListActivityResponse.parse(events));
});

export default router;
