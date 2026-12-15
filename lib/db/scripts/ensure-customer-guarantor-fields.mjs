import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before preparing customer and guarantor fields.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('instashop_customer_guarantor_schema_v1'))",
  );
  await client.query(`
    ALTER TABLE "customers"
      ADD COLUMN IF NOT EXISTS "father_name" text;
    ALTER TABLE "devices"
      ADD COLUMN IF NOT EXISTS "guarantor_name" text,
      ADD COLUMN IF NOT EXISTS "guarantor_father_name" text,
      ADD COLUMN IF NOT EXISTS "guarantor_cnic" text;
    ALTER TABLE "other_item_plans"
      ADD COLUMN IF NOT EXISTS "guarantor_name" text,
      ADD COLUMN IF NOT EXISTS "guarantor_father_name" text,
      ADD COLUMN IF NOT EXISTS "guarantor_cnic" text;
  `);
  await client.query("COMMIT");
  console.log("Customer and guarantor fields are ready.");
} catch {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error("Could not safely prepare customer and guarantor fields.");
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
