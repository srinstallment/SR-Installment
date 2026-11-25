import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before preparing device location fields.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('instashop_device_location_schema_v1'))",
  );
  await client.query(`
    ALTER TABLE "devices"
      ADD COLUMN IF NOT EXISTS "location_sharing_enabled" boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "location_consent_at" timestamp with time zone,
      ADD COLUMN IF NOT EXISTS "last_latitude" double precision,
      ADD COLUMN IF NOT EXISTS "last_longitude" double precision,
      ADD COLUMN IF NOT EXISTS "last_location_accuracy" double precision,
      ADD COLUMN IF NOT EXISTS "last_location_at" timestamp with time zone
  `);
  await client.query("COMMIT");
  console.log("Device location fields are ready.");
} catch {
  await client.query("ROLLBACK");
  console.error("Could not safely prepare device location fields.");
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
