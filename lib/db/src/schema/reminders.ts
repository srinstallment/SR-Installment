import { date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const remindersTable = pgTable("reminders", {
  id: uuid("id").defaultRandom().primaryKey(),
  customerName: text("customer_name").notNull(),
  phone: text("phone").notNull().default(""),
  reminderType: text("reminder_type").notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  priority: text("priority").notNull().default("Normal"),
  status: text("status").notNull().default("Upcoming"),
  subject: text("subject").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
