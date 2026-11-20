import {
  boolean,
  date,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { customersTable } from "./customers";

export type DeviceStatus =
  | "Pending"
  | "Active"
  | "Grace Period"
  | "Lock Queued"
  | "Locked"
  | "Unlock Queued"
  | "Release Queued"
  | "Released";

export const devicesTable = pgTable(
  "devices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customersTable.id, { onDelete: "restrict" }),
    model: text("model").notNull(),
    imei: text("imei").notNull(),
    serialNumber: text("serial_number"),
    principal: numeric("principal", { precision: 14, scale: 2, mode: "number" })
      .notNull(),
    profitPercent: numeric("profit_percent", {
      precision: 7,
      scale: 2,
      mode: "number",
    }),
    planNotes: text("plan_notes"),
    installmentCount: integer("installment_count").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    nextDueDate: date("next_due_date", { mode: "string" }).notNull(),
    graceDays: integer("grace_days").notNull().default(0),
    status: text("status").$type<DeviceStatus>().notNull().default("Pending"),
    agentEnrolled: boolean("agent_enrolled").notNull().default(false),
    enrollmentTokenHash: text("enrollment_token_hash"),
    enrollmentExpiresAt: timestamp("enrollment_expires_at", {
      withTimezone: true,
    }),
    agentTokenHash: text("agent_token_hash"),
    offlinePinSeedEncrypted: text("offline_pin_seed_encrypted"),
    offlineReleasePasswordHash: text("offline_release_password_hash"),
    offlineReleasePasswordEncrypted: text("offline_release_password_encrypted"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    lockMessage: text("lock_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("devices_imei_unique").on(table.imei),
    uniqueIndex("devices_offline_release_password_hash_unique").on(
      table.offlineReleasePasswordHash,
    ),
  ],
);
