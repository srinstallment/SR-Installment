import { sql } from "drizzle-orm";
import {
  date,
  check,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { devicesTable } from "./devices";
import { otherItemPlansTable } from "./other-item-plans";

export type InstallmentStatus = "Due" | "Paid" | "Overdue";

export const installmentsTable = pgTable(
  "installments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    deviceId: uuid("device_id")
      .references(() => devicesTable.id, { onDelete: "cascade" }),
    otherItemPlanId: uuid("other_item_plan_id")
      .references(() => otherItemPlansTable.id, { onDelete: "cascade" }),
    installmentNumber: integer("installment_number").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    amount: numeric("amount", { precision: 14, scale: 2, mode: "number" })
      .notNull(),
    paidAmount: numeric("paid_amount", {
      precision: 14,
      scale: 2,
      mode: "number",
    })
      .notNull()
      .default(0),
    status: text("status").$type<InstallmentStatus>().notNull().default("Due"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "installments_exactly_one_plan_owner_check",
      sql`(${table.deviceId} is not null and ${table.otherItemPlanId} is null) or (${table.deviceId} is null and ${table.otherItemPlanId} is not null)`,
    ),
    uniqueIndex("installments_device_number_unique").on(
      table.deviceId,
      table.installmentNumber,
    ),
    uniqueIndex("installments_other_item_number_unique").on(
      table.otherItemPlanId,
      table.installmentNumber,
    ),
  ],
);
