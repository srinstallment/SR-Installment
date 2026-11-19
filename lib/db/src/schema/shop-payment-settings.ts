import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const shopPaymentSettingsTable = pgTable("shop_payment_settings", {
  id: integer("id").primaryKey().default(1),
  shopName: text("shop_name").notNull().default(""),
  supportPhone: text("support_phone").notNull().default(""),
  easypaisaAccountName: text("easypaisa_account_name").notNull().default(""),
  easypaisaNumber: text("easypaisa_number").notNull().default(""),
  jazzcashAccountName: text("jazzcash_account_name").notNull().default(""),
  jazzcashNumber: text("jazzcash_number").notNull().default(""),
  bankDetails: text("bank_details").notNull().default(""),
  paymentInstructions: text("payment_instructions").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
