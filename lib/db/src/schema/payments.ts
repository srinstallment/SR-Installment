import {
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { installmentsTable } from "./installments";

export const paymentsTable = pgTable("payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  installmentId: uuid("installment_id")
    .notNull()
    .references(() => installmentsTable.id, { onDelete: "restrict" }),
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
});
