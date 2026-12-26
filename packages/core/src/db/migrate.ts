import { bootstrap } from "../bootstrap";
import { loadConfig } from "../config";
import { createDb } from "./client";
import { runMigrations } from "./migrations";

/** One-shot start step: migrate, seed built-in roles, create the Owner on an empty database. */
async function main(): Promise<void> {
  const cfg = loadConfig();
  await runMigrations(cfg.DATABASE_URL);
  const { db, sql } = createDb(cfg.DATABASE_URL, 2);
  try {
    const { ownerCreated } = await bootstrap(db, { ownerEmail: cfg.OWNER_EMAIL });
    console.log(`migrate: database is up to date${ownerCreated ? "; Owner created from OWNER_EMAIL" : ""}`);
    if (!cfg.OWNER_EMAIL) console.log("migrate: OWNER_EMAIL is not set, so no Owner was created");
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error("migrate failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
