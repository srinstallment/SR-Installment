import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before preparing device re-provisioning fields.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('instashop_device_reprovisioning_schema_v1'))",
  );
  await client.query(`
    ALTER TABLE "devices"
      ADD COLUMN IF NOT EXISTS "is_reprovisioning" boolean NOT NULL DEFAULT false
  `);
  await client.query("COMMIT");
  console.log("Device re-provisioning state field is ready.");
} catch {
  await client.query("ROLLBACK");
  console.error("Could not safely prepare device re-provisioning state.");
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
