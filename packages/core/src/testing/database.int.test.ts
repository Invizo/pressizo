import { afterEach, describe, expect, it } from "vitest";
import { createTempDatabase, templateName, type TempDatabase } from "./database";
import { runMigrations } from "../db/migrations";

const open: TempDatabase[] = [];
const make = async (migrated: boolean) => {
  const db = await createTempDatabase({ migrated });
  open.push(db);
  return db;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.drop()));
});

const shape = async (db: TempDatabase) => ({
  columns: await db.sql`select table_schema, table_name, column_name, data_type, is_nullable, column_default
    from information_schema.columns where table_schema in ('public', 'drizzle') order by 1, 2, 3`,
  indexes: await db.sql`select indexdef from pg_indexes where schemaname = 'public' order by 1`,
  constraints:
    await db.sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint order by 1, 2`,
  triggers:
    await db.sql`select pg_get_triggerdef(oid) as def from pg_trigger where not tgisinternal order by 1`,
  migrations: await db.sql`select hash from drizzle.__drizzle_migrations order by id`,
});

describe("test databases", () => {
  it("a copied database equals one that ran every migration itself", async () => {
    const [copied, direct] = await Promise.all([make(true), make(false)]);
    await runMigrations(direct.url);
    const [a, b] = await Promise.all([shape(copied), shape(direct)]);
    expect(a.migrations.length).toBeGreaterThan(0);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("databases made at the same time share nothing", async () => {
    const [one, two] = await Promise.all([make(true), make(true)]);
    await one.sql`create table only_here (id int)`;
    const found = await two.sql`select 1 from information_schema.tables where table_name = 'only_here'`;
    expect(found).toHaveLength(0);
  });

  it("nothing can connect to the original, so no test can change what the others copy", async () => {
    const db = await make(true);
    const [row] = await db.sql`select datallowconn from pg_database where datname = ${await templateName()}`;
    expect(row).toEqual({ datallowconn: false });
  });
});
