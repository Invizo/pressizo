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
  older = await migrationsBefore("post_updated_and_author_bio");
  await migrate(drizzle(db.sql), { migrationsFolder: older });
});
afterAll(async () => {
  await db?.drop();
  await rm(older, { recursive: true, force: true });
});

it("gives published posts the date of their last real save after publishing, and makes none up", async () => {
  await db.sql`insert into apps (slug, name) values ('shop', 'Shop')`;
  const post = async (
    slug: string,
    status: string,
    log: [action: string, day: number, unchanged?: boolean][],
  ) => {
    const [row] = await db.sql`insert into posts (app_slug, slug, date, status, updated_at)
      values ('shop', ${slug}, '2027-01-01', ${status}, '2027-01-30') returning id`;
    for (const [action, day, unchanged] of log)
      await db.sql`insert into activity_log (at, action, target_type, target_id, details)
        values (${`2027-01-0${day}T08:00:00Z`}, ${action}, 'post', ${row!.id as string},
          ${JSON.stringify(unchanged === undefined ? {} : { unchanged })}::text::jsonb)`;
  };
  const [saved, out] = ["post.saved", "post.made_visible"];
  await post("updated", "visible", [
    [saved, 2, false],
    [out, 2],
    [saved, 5, false],
    [saved, 8, false],
    [saved, 9, true],
  ]);
  await post("never-updated", "visible", [
    [saved, 2, false],
    [out, 2],
    [saved, 3, true],
  ]);
  await post("published-again", "visible", [
    [out, 2],
    [saved, 5, false],
    [out, 6],
  ]);
  await post("nothing-known", "visible", []);
  await post("draft", "hidden", [
    [out, 2],
    [saved, 5, false],
  ]);

  await migrate(drizzle(db.sql), { migrationsFolder });
  const rows = await db.sql`select slug, (content_updated_at at time zone 'UTC')::text as at from posts`;
  expect(Object.fromEntries(rows.map((r) => [r.slug, r.at]))).toEqual({
    draft: null,
    "never-updated": null,
    "nothing-known": null,
    "published-again": null,
    updated: "2027-01-08 08:00:00",
  });
});
