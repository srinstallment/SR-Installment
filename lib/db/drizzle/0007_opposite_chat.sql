CREATE TABLE "other_item_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"item_description" text NOT NULL,
	"serial_number" text,
	"principal" numeric(14, 2) NOT NULL,
	"profit_percent" numeric(7, 2),
	"plan_notes" text,
	"installment_count" integer NOT NULL,
	"start_date" date NOT NULL,
	"next_due_date" date,
	"grace_days" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "installments" ALTER COLUMN "device_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "installments" ADD COLUMN "other_item_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "other_item_plans" ADD CONSTRAINT "other_item_plans_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installments" ADD CONSTRAINT "installments_other_item_plan_id_other_item_plans_id_fk" FOREIGN KEY ("other_item_plan_id") REFERENCES "public"."other_item_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "installments_other_item_number_unique" ON "installments" USING btree ("other_item_plan_id","installment_number");--> statement-breakpoint
ALTER TABLE "installments" ADD CONSTRAINT "installments_exactly_one_plan_owner_check" CHECK (("installments"."device_id" is not null and "installments"."other_item_plan_id" is null) or ("installments"."device_id" is null and "installments"."other_item_plan_id" is not null));