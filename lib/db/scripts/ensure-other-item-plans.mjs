import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before applying the installment schema.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
let currentStep = "begin transaction";

try {
  await client.query("BEGIN");
  currentStep = "acquire schema lock";
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('instashop_other_item_plans_schema_v1'))",
  );
  currentStep = "create other_item_plans table";
  await client.query(`
    CREATE TABLE IF NOT EXISTS "other_item_plans" (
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
    )
  `);
  currentStep = "make installments.device_id nullable";
  await client.query(
    'ALTER TABLE "installments" ALTER COLUMN "device_id" DROP NOT NULL',
  );
  currentStep = "add installments.other_item_plan_id";
  await client.query(
    'ALTER TABLE "installments" ADD COLUMN IF NOT EXISTS "other_item_plan_id" uuid',
  );
  currentStep = "add installment ownership constraints";
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'other_item_plans_customer_id_customers_id_fk'
          AND conrelid = 'public.other_item_plans'::regclass
      ) THEN
        ALTER TABLE "other_item_plans"
          ADD CONSTRAINT "other_item_plans_customer_id_customers_id_fk"
          FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id")
          ON DELETE RESTRICT ON UPDATE NO ACTION;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'installments_other_item_plan_id_other_item_plans_id_fk'
          AND conrelid = 'public.installments'::regclass
      ) THEN
        ALTER TABLE "installments"
          ADD CONSTRAINT "installments_other_item_plan_id_other_item_plans_id_fk"
          FOREIGN KEY ("other_item_plan_id") REFERENCES "public"."other_item_plans"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'installments_exactly_one_plan_owner_check'
          AND conrelid = 'public.installments'::regclass
      ) THEN
        ALTER TABLE "installments"
          ADD CONSTRAINT "installments_exactly_one_plan_owner_check"
          CHECK (
            ("device_id" IS NOT NULL AND "other_item_plan_id" IS NULL)
            OR ("device_id" IS NULL AND "other_item_plan_id" IS NOT NULL)
          );
      END IF;
    END $$;
  `);
  currentStep = "create other-item installment index";
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS "installments_other_item_number_unique"
    ON "installments" USING btree ("other_item_plan_id", "installment_number")
  `);
  currentStep = "commit schema changes";
  await client.query("COMMIT");
  console.log("Other-item installment schema is ready.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  const details = error && typeof error === "object" ? error : {};
  const message =
    typeof details.message === "string"
      ? details.message.replace(
          /\bpostgres(?:ql)?:\/\/[^\s"'`]+/gi,
          "[redacted database URL]",
        )
      : "Unknown database error";
  console.error("Could not safely prepare the other-item installment schema.", {
    step: currentStep,
    code: typeof details.code === "string" ? details.code : undefined,
    message,
    schema: typeof details.schema === "string" ? details.schema : undefined,
    table: typeof details.table === "string" ? details.table : undefined,
    column: typeof details.column === "string" ? details.column : undefined,
    constraint:
      typeof details.constraint === "string" ? details.constraint : undefined,
  });
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
