import { rm } from "node:fs/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, beforeEach, afterEach, expect, it } from "vitest";
import { readProfile } from "../site/validate";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { migrationsBefore } from "../testing/older-migrations";
import { REGISTRY_SITE } from "../testing/site";
import { migrationsFolder } from "./migrations";

let db: TempDatabase;
let older: string;
beforeAll(async () => {
  older = await migrationsBefore("site_profile");
});
afterAll(() => rm(older, { recursive: true, force: true }));
beforeEach(async () => {
  db = await createTempDatabase({ migrated: false });
  await migrate(drizzle(db.sql), { migrationsFolder: older });
});
afterEach(() => db?.drop());

const update = () => migrate(drizzle(db.sql), { migrationsFolder });
const profile = async () =>
  (await db.sql`select value from settings where key = 'site.profile'`)[0]?.value ?? null;

it("gives a Studio with a connected repository the site it was written for", async () => {
  await db.sql`insert into repo_connection (installation_id, owner, repo, branch) values ('1', 'example-org', 'site', 'main')`;
  await update();
  expect(await profile()).toEqual(REGISTRY_SITE);
  expect(readProfile(await profile())).toEqual({ ok: true, profile: REGISTRY_SITE });
});

it("does the same when only posts are left, and keeps them as they are", async () => {
  await db.sql`insert into apps (slug, name) values ('gridora', 'Gridora')`;
  await db.sql`insert into posts (app_slug, slug, date, title) values ('gridora', 'first', '2026-05-01', 'First')`;
  await update();
  expect(await profile()).toEqual(REGISTRY_SITE);
  expect(await db.sql`select title, front_matter from posts`).toMatchObject([
    { title: "First", front_matter: null },
  ]);
});

it("gives a new installation no site", async () => {
  await update();
  expect(await profile()).toBeNull();
});
