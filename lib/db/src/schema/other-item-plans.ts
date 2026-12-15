import {
  date,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { customersTable } from "./customers";

export const otherItemPlansTable = pgTable("other_item_plans", {
  id: uuid("id").defaultRandom().primaryKey(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customersTable.id, { onDelete: "restrict" }),
  guarantorName: text("guarantor_name"),
  guarantorFatherName: text("guarantor_father_name"),
  guarantorCnic: text("guarantor_cnic"),
  itemDescription: text("item_description").notNull(),
  serialNumber: text("serial_number"),
  principal: numeric("principal", { precision: 14, scale: 2, mode: "number" })
    .notNull(),
  originalPrice: numeric("original_price", {
    precision: 14,
    scale: 2,
    mode: "number",
  })
    .notNull()
    .default(0),
  advanceAmount: numeric("advance_amount", {
    precision: 14,
    scale: 2,
    mode: "number",
  })
    .notNull()
    .default(0),
  profitPercent: numeric("profit_percent", {
    precision: 7,
    scale: 2,
    mode: "number",
  }),
  planNotes: text("plan_notes"),
  installmentCount: integer("installment_count").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  nextDueDate: date("next_due_date", { mode: "string" }),
  graceDays: integer("grace_days").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
