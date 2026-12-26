import { rm } from "node:fs/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { migrationsBefore } from "../testing/older-migrations";
import { TOOLS_OFF, readToolSettings } from "../tools/access";
import { createDb } from "./client";
import { migrationsFolder } from "./migrations";

let db: TempDatabase;
let older: string;
beforeAll(async () => {
  db = await createTempDatabase({ migrated: false });
  older = await migrationsBefore("connected_tools");
  await migrate(drizzle(db.sql), { migrationsFolder: older });
});
afterAll(async () => {
  await db?.drop();
  await rm(older, { recursive: true, force: true });
});

it("updates a Studio that is in use: everything stays, and no tool has access", async () => {
  await db.sql`insert into roles (name, built_in_key, permissions) values ('Owner', 'owner', '{}') on conflict do nothing`;
  const [role] = await db.sql`select id from roles where built_in_key = 'owner'`;
  await db.sql`insert into members (email, name, role_id, status) values ('owner@example.com', 'Olive Owner', ${role!.id}, 'active')`;
  await db.sql`insert into apps (slug, name) values ('gridora', 'Gridora')`;
  await db.sql`insert into activity_log (action, details) values ('post.made_visible', '{"slug":"first"}')`;
  const count = async () => {
    const [row] =
      await db.sql`select (select count(*) from members)::int as members, (select count(*) from apps)::int as apps,
      (select count(*) from activity_log)::int as entries, (select count(*) from roles)::int as roles`;
    return { ...row };
  };
  const before = await count();
  await migrate(drizzle(db.sql), { migrationsFolder });
  expect(await count()).toEqual(before);
  const handle = createDb(db.url, 1);
  expect(await readToolSettings(handle.db)).toEqual(TOOLS_OFF);
  await handle.sql.end();
  const [tokens] = await db.sql`select count(*)::int as n from access_tokens`;
  expect(tokens!.n).toBe(0);
});
