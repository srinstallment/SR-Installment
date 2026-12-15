import { date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const customersTable = pgTable("customers", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  fatherName: text("father_name"),
  phone: text("phone").notNull(),
  email: text("email"),
  nationalId: text("national_id"),
  city: text("city"),
  joinedDate: date("joined_date", { mode: "string" }),
  address: text("address"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
