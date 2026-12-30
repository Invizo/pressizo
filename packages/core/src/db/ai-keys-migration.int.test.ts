import { rm } from "node:fs/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, expect, it } from "vitest";
import { ownKeys, readKey } from "../ai/connection";
import { createSecretBox } from "../crypto/secrets";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { migrationsBefore } from "../testing/older-migrations";
import { createDb } from "./client";
import { migrationsFolder } from "./migrations";

const open: { db: TempDatabase; older: string }[] = [];

/** A database as it was just before the migration `tag`. */
async function studioBefore(tag: string): Promise<TempDatabase> {
  const db = await createTempDatabase({ migrated: false });
  const older = await migrationsBefore(tag);
  open.push({ db, older });
  await migrate(drizzle(db.sql), { migrationsFolder: older });
  return db;
}
afterAll(async () => {
  for (const { db, older } of open) {
    await db.drop();
    await rm(older, { recursive: true, force: true });
  }
});

async function twoPeople(db: TempDatabase): Promise<[string, string]> {
  await db.sql`insert into roles (name, built_in_key, permissions) values ('Owner', 'owner', '{}') on conflict do nothing`;
  const [role] = await db.sql`select id from roles where built_in_key = 'owner'`;
  const people = await db.sql`insert into members (email, name, role_id, status) values
    ('owner@example.com', 'Olive Owner', ${role!.id}, 'active'),
    ('writer@example.com', 'Wim Writer', ${role!.id}, 'active') returning id`;
  return people.map((p) => p.id as string) as [string, string];
}

it("updates a Studio that is in use: OpenAI keys and the chosen model keep working, and an older version still finds its table", async () => {
  const db = await studioBefore("ai_keys");
  const box = createSecretBox({ current: 1, keys: { 1: Buffer.alloc(32, 3) } });
  const [owner, writer] = await twoPeople(db);
  const checked = new Date("2026-12-01T10:00:00Z");
  await db.sql`insert into ai_connections (member_id, credential_enc, checked_at)
    values (${owner}, ${box.encrypt("sk-mock-before")}, ${checked.toISOString()})`;
  await db.sql`insert into settings (key, value) values ('ai.model', '"mock-model"')`;

  await migrate(drizzle(db.sql), { migrationsFolder });

  const handle = createDb(db.url, 1);
  try {
    expect(await ownKeys(handle, owner)).toEqual({
      inUse: "openai",
      connected: [{ provider: "openai", checkedAt: checked, model: "mock-model", shared: true }],
    });
    expect(await readKey({ db: handle.db, box }, owner, "openai")).toEqual({
      ok: true,
      key: "sk-mock-before",
    });
    expect(await ownKeys(handle, writer)).toEqual({ inUse: null, connected: [] });
  } finally {
    await handle.sql.end();
  }
  const [old] = await db.sql`select count(*)::int as n from ai_connections`;
  expect(old!.n).toBe(1);
});

it("gives everyone the model an Owner had picked for their provider, and keeps the settings for an older version", async () => {
  const db = await studioBefore("ai_key_model");
  const [owner, writer] = await twoPeople(db);
  await db.sql`insert into ai_keys (member_id, provider, credential_enc, checked_at) values
    (${owner}, 'deepseek', 'x', now()), (${owner}, 'glm', 'x', now()), (${writer}, 'openai', 'x', now())`;
  await db.sql`insert into settings (key, value) values
    ('ai.model', '"mock-model"'), ('ai.model.deepseek', '"deepseek-mock-flash"')`;

  await migrate(drizzle(db.sql), { migrationsFolder });

  expect(await db.sql`select provider, model from ai_keys order by provider`).toEqual([
    { provider: "deepseek", model: "deepseek-mock-flash" },
    { provider: "glm", model: null },
    { provider: "openai", model: "mock-model" },
  ]);
  expect(await db.sql`select key from settings where key like 'ai.model%'`).toHaveLength(2);
});
