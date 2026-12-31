import { rm } from "node:fs/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { migrationsBefore } from "../testing/older-migrations";
import { migrationsFolder } from "./migrations";

let db: TempDatabase;
let older: string;
beforeAll(async () => {
  db = await createTempDatabase({ migrated: false });
  older = await migrationsBefore("website_keys");
  await migrate(drizzle(db.sql), { migrationsFolder: older });
});
afterAll(async () => {
  await db?.drop();
  await rm(older, { recursive: true, force: true });
});

it("changes no app and no post of a Studio in use, and gives no website access", async () => {
  await db.sql`insert into apps (slug, name, in_site) values ('gridora', 'Gridora', true), ('gone', 'Gone', false)`;
  await db.sql`insert into posts (app_slug, slug, title, date, status) values ('gridora', 'first', 'First', '2026-11-02', 'visible')`;
  const read = async () => ({
    apps: await db.sql`select to_jsonb(a) - 'removed_at' - 'show_authors' as row from apps a order by slug`,
    posts:
      await db.sql`select to_jsonb(p) - 'category' - 'focus_keyword' - 'content_updated_at' - 'schema_markup' - 'show_contents' as row from posts p`,
  });
  const before = await read();
  await migrate(drizzle(db.sql), { migrationsFolder });
  expect(await read()).toEqual(before);
  const [now] = await db.sql`select (select count(*) from website_keys)::int as keys,
    (select count(*) from apps where removed_at is not null)::int as removed`;
  expect({ ...now }).toEqual({ keys: 0, removed: 0 });
});
