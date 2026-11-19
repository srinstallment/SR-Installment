CREATE TABLE "shop_payment_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"shop_name" text DEFAULT '' NOT NULL,
	"support_phone" text DEFAULT '' NOT NULL,
	"easypaisa_account_name" text DEFAULT '' NOT NULL,
	"easypaisa_number" text DEFAULT '' NOT NULL,
	"jazzcash_account_name" text DEFAULT '' NOT NULL,
	"jazzcash_number" text DEFAULT '' NOT NULL,
	"bank_details" text DEFAULT '' NOT NULL,
	"payment_instructions" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "offline_pin_seed_encrypted" text;