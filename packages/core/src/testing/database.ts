import { createHash, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import { migrationsFolder, runMigrations } from "../db/migrations";
import type { SiteProfile } from "../site/profile";
import { testDatabaseUrl } from "./env";
import { REGISTRY_SITE } from "./site";

export type TempDatabase = { url: string; sql: postgres.Sql; drop: () => Promise<void> };

/** One original per state of the migration files, so a changed migration is never tested against an old copy. */
export async function templateName(): Promise<string> {
  const hash = createHash("sha256");
  const files = (await readdir(migrationsFolder, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile())
    .map((f) => path.join(f.parentPath, f.name))
    .sort();
  for (const file of files) hash.update(path.relative(migrationsFolder, file)).update(await readFile(file));
  return `studio_tpl_${hash.digest("hex").slice(0, 16)}`;
}

/** Runs the migrations once per Postgres server. Test files that start together wait for the first one. */
async function ensureTemplate(admin: postgres.Sql, adminUrl: string): Promise<string> {
  const name = await templateName();
  const exists = async () => (await admin`select 1 from pg_database where datname = ${name}`).length > 0;
  if (await exists()) return name;
  await admin`select pg_advisory_lock(hashtext('studio_tpl'))`;
  try {
    if (await exists()) return name;
    // The final name appears only after every migration ran, so an interrupted run leaves nothing half done.
    const building = `${name}_new`;
    await admin.unsafe(`drop database if exists ${building} with (force)`);
    await admin.unsafe(`create database ${building}`);
    const url = new URL(adminUrl);
    url.pathname = `/${building}`;
    await runMigrations(url.toString());
    await admin.unsafe(`alter database ${building} with allow_connections false`);
    await admin.unsafe(`alter database ${building} rename to ${name}`);
    return name;
  } finally {
    await admin`select pg_advisory_unlock(hashtext('studio_tpl'))`;
  }
}

/**
 * Creates a database next to the test database: empty, or `migrated` as a copy of one that ran every migration. A
 * migrated one has a site that is set up, REGISTRY_SITE unless `site` names another; `site: null` leaves it out.
 */
export async function createTempDatabase(
  options: { migrated?: boolean; site?: SiteProfile | null } = {},
): Promise<TempDatabase> {
  const adminUrl = testDatabaseUrl();
  const name = `studio_t_${randomBytes(6).toString("hex")}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    const template = options.migrated ? ` template ${await ensureTemplate(admin, adminUrl)}` : "";
    await admin.unsafe(`create database ${name}${template}`);
  } finally {
    await admin.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const sql = postgres(url.toString(), { max: 4, onnotice: () => {} });
  const site = options.site === undefined ? REGISTRY_SITE : options.site;
  if (options.migrated && site)
    await sql`insert into settings (key, value) values ('site.profile', ${sql.json(site)})`;
  return {
    url: url.toString(),
    sql,
    drop: async () => {
      await sql.end({ timeout: 1 });
      const cleanup = postgres(adminUrl, { max: 1, onnotice: () => {} });
      await cleanup.unsafe(`drop database if exists ${name} with (force)`);
      await cleanup.end();
    },
  };
}
