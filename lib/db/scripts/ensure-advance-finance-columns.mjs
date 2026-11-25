import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before preparing advance finance fields.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('instashop_advance_finance_schema_v1'))",
  );
  await client.query(`
    ALTER TABLE "devices"
      ADD COLUMN IF NOT EXISTS "original_price" numeric(14, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "advance_amount" numeric(14, 2) NOT NULL DEFAULT 0;
    ALTER TABLE "other_item_plans"
      ADD COLUMN IF NOT EXISTS "original_price" numeric(14, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "advance_amount" numeric(14, 2) NOT NULL DEFAULT 0;
    UPDATE "devices"
      SET "original_price" = "principal"
      WHERE "original_price" = 0 AND "advance_amount" = 0;
    UPDATE "other_item_plans"
      SET "original_price" = "principal"
      WHERE "original_price" = 0 AND "advance_amount" = 0;
    ALTER TABLE "payments"
      ALTER COLUMN "installment_id" DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS "device_id" uuid,
      ADD COLUMN IF NOT EXISTS "other_item_plan_id" uuid;
  `);
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_device_id_devices_id_fk') THEN
        ALTER TABLE "payments" ADD CONSTRAINT "payments_device_id_devices_id_fk"
          FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_other_item_plan_id_other_item_plans_id_fk') THEN
        ALTER TABLE "payments" ADD CONSTRAINT "payments_other_item_plan_id_other_item_plans_id_fk"
          FOREIGN KEY ("other_item_plan_id") REFERENCES "other_item_plans"("id") ON DELETE RESTRICT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_exactly_one_owner_check') THEN
        ALTER TABLE "payments" ADD CONSTRAINT "payments_exactly_one_owner_check"
          CHECK (
            ("installment_id" IS NOT NULL AND "device_id" IS NULL AND "other_item_plan_id" IS NULL)
            OR
            ("installment_id" IS NULL AND (
              ("device_id" IS NOT NULL AND "other_item_plan_id" IS NULL)
              OR ("device_id" IS NULL AND "other_item_plan_id" IS NOT NULL)
            ))
          );
      END IF;
    END
    $$;
  `);
  await client.query("COMMIT");
  console.log("Advance finance fields are ready.");
} catch {
  await client.query("ROLLBACK");
  console.error("Could not safely prepare advance finance fields.");
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
