import {
  boolean,
  date,
  doublePrecision,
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
    guarantorName: text("guarantor_name"),
    guarantorFatherName: text("guarantor_father_name"),
    guarantorCnic: text("guarantor_cnic"),
    model: text("model").notNull(),
    imei: text("imei").notNull(),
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
    nextDueDate: date("next_due_date", { mode: "string" }).notNull(),
    graceDays: integer("grace_days").notNull().default(0),
    status: text("status").$type<DeviceStatus>().notNull().default("Pending"),
    agentEnrolled: boolean("agent_enrolled").notNull().default(false),
    isReprovisioning: boolean("is_reprovisioning").notNull().default(false),
    enrollmentTokenHash: text("enrollment_token_hash"),
    enrollmentTokenGeneration: integer("enrollment_token_generation")
      .notNull()
      .default(0),
    enrollmentExpiresAt: timestamp("enrollment_expires_at", {
      withTimezone: true,
    }),
    agentTokenHash: text("agent_token_hash"),
    offlinePinSeedEncrypted: text("offline_pin_seed_encrypted"),
    offlineReleasePasswordHash: text("offline_release_password_hash"),
    offlineReleasePasswordEncrypted: text("offline_release_password_encrypted"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    locationSharingEnabled: boolean("location_sharing_enabled")
      .notNull()
      .default(false),
    locationConsentAt: timestamp("location_consent_at", { withTimezone: true }),
    lastLatitude: doublePrecision("last_latitude"),
    lastLongitude: doublePrecision("last_longitude"),
    lastLocationAccuracy: doublePrecision("last_location_accuracy"),
    lastLocationAt: timestamp("last_location_at", { withTimezone: true }),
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
