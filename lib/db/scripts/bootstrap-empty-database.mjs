import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const coreTables = [
  "activity",
  "customers",
  "device_commands",
  "devices",
  "email_logs",
  "installments",
  "payments",
];

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before initializing the database.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
let hasBootstrapLock = false;

try {
  await client.query("SELECT pg_advisory_lock(hashtext($1))", [
    "sr_installment_empty_database_bootstrap_v1",
  ]);
  hasBootstrapLock = true;

  const { rows } = await client.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
  );
  const existingTables = new Set(rows.map((row) => row.table_name));
  const { rows: migrationRows } = await client.query(
    `SELECT EXISTS (
       SELECT 1
       FROM information_schema.tables
       WHERE table_schema = 'drizzle'
         AND table_name = '__drizzle_migrations'
         AND table_type = 'BASE TABLE'
     ) AS has_migration_history`,
  );
  const hasMigrationHistory = migrationRows[0]?.has_migration_history === true;
  const existingCoreTables = coreTables.filter((table) =>
    existingTables.has(table),
  );

  if (existingTables.size === 0 || hasMigrationHistory) {
    const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
    const migrationsFolder = path.resolve(scriptDirectory, "../drizzle");
    console.info(
      hasMigrationHistory
        ? "Drizzle migration history detected; applying any pending SR Installment migrations."
        : "Empty database detected; creating the SR Installment schema.",
    );
    await migrate(drizzle(client), { migrationsFolder });
    console.info("SR Installment database migrations are ready.");
  } else if (existingCoreTables.length === coreTables.length) {
    console.info("Existing SR Installment schema detected; leaving it unchanged.");
  } else {
    const missingCoreTables = coreTables.filter(
      (table) => !existingTables.has(table),
    );
    throw new Error(
      `Database is not empty but is missing core tables (${missingCoreTables.join(", ")}). ` +
        "Automatic initialization was skipped to protect existing data.",
    );
  }
} catch (error) {
  console.error(
    "Could not safely initialize the SR Installment database.",
    error instanceof Error ? error.message : "Unknown database error",
  );
  process.exitCode = 1;
} finally {
  if (hasBootstrapLock) {
    await client
      .query("SELECT pg_advisory_unlock(hashtext($1))", [
        "sr_installment_empty_database_bootstrap_v1",
      ])
      .catch(() => undefined);
  }
  client.release();
  await pool.end();
}
