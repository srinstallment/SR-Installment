import {
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { devicesTable } from "./devices";

export type DeviceCommandAction =
  | "lock"
  | "unlock"
  | "grace_unlock"
  | "release"
  | "siren";
export type DeviceCommandStatus = "queued" | "applied" | "failed";

export const deviceCommandsTable = pgTable("device_commands", {
  id: uuid("id").defaultRandom().primaryKey(),
  deviceId: uuid("device_id")
    .notNull()
    .references(() => devicesTable.id, { onDelete: "cascade" }),
  action: text("action").$type<DeviceCommandAction>().notNull(),
  message: text("message"),
  status: text("status")
    .$type<DeviceCommandStatus>()
    .notNull()
    .default("queued"),
  previousDeviceStatus: text("previous_device_status"),
  requestedBy: text("requested_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  resultDetails: text("result_details"),
});
