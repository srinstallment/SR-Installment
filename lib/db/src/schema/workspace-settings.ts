import { integer, jsonb, pgTable, timestamp } from "drizzle-orm/pg-core";

export const workspaceSettingsTable = pgTable("workspace_settings", {
  id: integer("id").primaryKey().default(1),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
