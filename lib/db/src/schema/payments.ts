import { sql } from "drizzle-orm";
import {
  check,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { devicesTable } from "./devices";
import { installmentsTable } from "./installments";
import { otherItemPlansTable } from "./other-item-plans";

export const paymentsTable = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    installmentId: uuid("installment_id").references(
      () => installmentsTable.id,
      { onDelete: "restrict" },
    ),
    deviceId: uuid("device_id").references(() => devicesTable.id, {
      onDelete: "restrict",
    }),
    otherItemPlanId: uuid("other_item_plan_id").references(
      () => otherItemPlansTable.id,
      { onDelete: "restrict" },
    ),
    amount: numeric("amount", { precision: 14, scale: 2, mode: "number" })
      .notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    recordedBy: text("recorded_by").notNull(),
    notes: text("notes").notNull().default(""),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "payments_exactly_one_owner_check",
      sql`(${table.installmentId} is not null and ${table.deviceId} is null and ${table.otherItemPlanId} is null) or (${table.installmentId} is null and ((${table.deviceId} is not null and ${table.otherItemPlanId} is null) or (${table.deviceId} is null and ${table.otherItemPlanId} is not null)))`,
    ),
  ],
);
