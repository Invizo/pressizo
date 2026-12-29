import { nameFromAddress } from "../apps/add";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { migrationsFolder, runMigrations } from "./migrations";

/** Brings an empty database to the state before one migration, as an existing Studio has it. */
async function migrateUpTo(temp: TempDatabase, before: number): Promise<void> {
  const old = mkdtempSync(path.join(tmpdir(), "studio-old-migrations-"));
  cpSync(migrationsFolder, old, { recursive: true });
  const journalPath = path.join(old, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => Number(e.tag.slice(0, 4)) < before);
  writeFileSync(journalPath, JSON.stringify(journal));
  const client = postgres(temp.url, { max: 1, onnotice: () => {} });
  await migrate(drizzle(client), { migrationsFolder: old });
  await client.end();
}

/** Migration 0006 on a database that holds the roles of the earlier version, with an edit in one of them. */
describe("migration 0006: role scope and the two new permissions", () => {
  let temp: TempDatabase;
  beforeAll(async () => {
    temp = await createTempDatabase();
    await migrateUpTo(temp, 6);
    await temp.sql.unsafe(`
      insert into roles (built_in_key, name, permissions) values
        ('owner', 'Owner', '{blog.view,workspace.roles}'),
        ('admin', 'Admin', '{blog.view,workspace.roles}'),
        ('editor', 'Editor', '{blog.view,blog.write}'),
        ('writer', 'Writer', '{blog.view,blog.write,blog.upload,social.draft}'),
        ('social_manager', 'Social manager', '{social.draft}'),
        ('viewer', 'Viewer', '{blog.view,workspace.analytics}')`);
    await temp.sql.unsafe(`insert into roles (name, permissions) values ('Reviewer', '{blog.view}')`);
    await runMigrations(temp.url);
  });
  afterAll(async () => temp?.drop());

  const permissionsOf = async (name: string) =>
    (await temp.sql<{ permissions: string[] }[]>`select permissions from roles where name = ${name}`)[0]!
      .permissions;

  // From further down: Owner and Admin get workspace.tools (0016), they and Editor blog.categories (0029), and 0034
  // brings the docs.
  it("keeps the edits already made to each role and adds only the two permissions", async () => {
    expect(await permissionsOf("Editor")).toEqual([
      "blog.view",
      "blog.write",
      "ai.use",
      "blog.categories",
      "marketing.docs",
    ]);
    expect(await permissionsOf("Writer")).toEqual([
      "blog.view",
      "blog.write",
      "blog.upload",
      "social.draft",
      "ai.use",
      "marketing.docs",
    ]);
    expect(await permissionsOf("Social manager")).toEqual(["social.draft", "ai.use", "marketing.docs"]);
    expect(await permissionsOf("Admin")).toEqual([
      "blog.view",
      "workspace.roles",
      "ai.use",
      "workspace.tools",
      "blog.categories",
      "marketing.docs",
      "marketing.manage",
    ]);
    expect(await permissionsOf("Owner")).toEqual([
      "blog.view",
      "workspace.roles",
      "ai.use",
      "workspace.setup",
      "workspace.tools",
      "blog.categories",
      "marketing.docs",
      "marketing.manage",
    ]);
  });

  it("gives Viewer and custom roles neither permission", async () => {
    expect(await permissionsOf("Viewer")).toEqual(["blog.view", "workspace.analytics"]);
    expect(await permissionsOf("Reviewer")).toEqual(["blog.view"]);
  });

  it("gives every role an app scope of null, meaning all apps", async () => {
    const rows = await temp.sql<{ app_scope: string[] | null }[]>`select app_scope from roles`;
    expect(rows.length).toBe(7);
    expect(rows.every((r) => r.app_scope === null)).toBe(true);
  });
});

/** Migration 0016 on a Studio in use: an edited Admin, a custom role and an AI app that is already connected. */
describe("migration 0016: connections per member", () => {
  let temp: TempDatabase;
  beforeAll(async () => {
    temp = await createTempDatabase();
    await migrateUpTo(temp, 16);
    await temp.sql.unsafe(`
      insert into roles (built_in_key, name, permissions) values
        ('owner', 'Owner', '{blog.view,workspace.setup}'),
        ('admin', 'Admin', '{blog.view}'),
        ('editor', 'Editor', '{blog.view,blog.write}')`);
    await temp.sql.unsafe(`insert into roles (name, permissions) values ('Reviewer', '{blog.view}')`);
    await temp.sql.unsafe(`
      insert into members (email, name, role_id) select 'editor@example.com', 'Ed', id from roles where name = 'Editor'`);
    await temp.sql.unsafe(`
      insert into oauth_clients (client_id, kind, name, redirect_uris)
      values ('client-1', 'registered', 'Claude', '{http://127.0.0.1/cb}')`);
    await temp.sql.unsafe(`
      insert into oauth_grants (client_id, member_id, client_name, scopes)
      select 'client-1', id, 'Claude', '{read}' from members`);
    await runMigrations(temp.url);
  });
  afterAll(async () => temp?.drop());

  it("gives Owner and Admin the permission to manage connections, and nobody else", async () => {
    const rows = await temp.sql<{ name: string }[]>`
      select name from roles where 'workspace.tools' = any(permissions) order by name`;
    expect(rows.map((r) => r.name)).toEqual(["Admin", "Owner"]);
  });

  it("keeps an app that was connected before, without a connection of its own", async () => {
    const rows = await temp.sql<{ connection_id: string | null; scopes: string[] }[]>`
      select connection_id, scopes from oauth_grants`;
    expect(rows).toEqual([{ connection_id: null, scopes: ["read"] }]);
  });
});

/** Migration 0029 on a Studio in use, with a role of its own that kept the categories until now. */
describe("migration 0029: a permission for categories and tags", () => {
  let temp: TempDatabase;
  beforeAll(async () => {
    temp = await createTempDatabase();
    await migrateUpTo(temp, 29);
    await temp.sql.unsafe(`
      insert into roles (built_in_key, name, permissions) values
        ('owner', 'Owner', '{blog.view,workspace.apps}'),
        ('admin', 'Admin', '{blog.view,workspace.apps}'),
        ('editor', 'Editor', '{blog.view,blog.write}'),
        ('writer', 'Writer', '{blog.view,blog.write}')`);
    await temp.sql.unsafe(`
      insert into roles (name, permissions) values
        ('Site keeper', '{workspace.apps}'), ('Reviewer', '{blog.view}')`);
    await runMigrations(temp.url);
  });
  afterAll(async () => temp?.drop());

  it("gives it once to Editor and to every role that could keep them before, and to nobody else", async () => {
    const rows = await temp.sql<{ name: string; times: number }[]>`
      select name, cardinality(array_positions(permissions, 'blog.categories')) as times from roles order by name`;
    expect(Object.fromEntries(rows.map((r) => [r.name, r.times]))).toEqual({
      Admin: 1,
      Editor: 1,
      Owner: 1,
      Reviewer: 0,
      "Site keeper": 1,
      Writer: 0,
    });
  });
});

/** Migration 0034 on a Studio in use: a role made by hand gets nothing it was not given. */
describe("migration 0034: permissions for docs", () => {
  let temp: TempDatabase;
  beforeAll(async () => {
    temp = await createTempDatabase();
    await migrateUpTo(temp, 34);
    await temp.sql.unsafe(`
      insert into roles (built_in_key, name, permissions) values
        ('owner', 'Owner', '{blog.view}'), ('admin', 'Admin', '{blog.view}'), ('editor', 'Editor', '{blog.view}'),
        ('writer', 'Writer', '{blog.view}'), ('social_manager', 'Social manager', '{social.draft}'),
        ('viewer', 'Viewer', '{blog.view}')`);
    await temp.sql.unsafe(
      `insert into roles (name, permissions) values ('Made by hand', '{blog.view,blog.write}')`,
    );
    await runMigrations(temp.url);
  });
  afterAll(async () => temp?.drop());

  it("lets the starting roles write docs, and only Owner and Admin lock them", async () => {
    const holders = async (permission: string) =>
      (
        await temp.sql<{ name: string }[]>`
          select name from roles where ${permission} = any(permissions) order by name`
      ).map((r) => r.name);
    expect(await holders("marketing.docs")).toEqual(["Admin", "Editor", "Owner", "Social manager", "Writer"]);
    expect(await holders("marketing.manage")).toEqual(["Admin", "Owner"]);
  });
});

/** Migration 0032. The rule for new apps is nameFromAddress() in apps/add.ts; both must give the same names. */
describe("migration 0032: names of apps that were web addresses", () => {
  const typed = [
    "https://example.com/my-app/",
    "https://example.com/tools/stock_sync?a=1",
    "http://www.example.org",
    "https://example.net/",
    "example.com",
    "Shop https://example.com",
  ];
  let temp: TempDatabase;
  beforeAll(async () => {
    temp = await createTempDatabase();
    await migrateUpTo(temp, 32);
    for (const [i, name] of typed.entries())
      await temp.sql`insert into apps (slug, name) values (${`app-${i}`}, ${name})`;
    await runMigrations(temp.url);
  });
  afterAll(async () => temp?.drop());

  it("gives them a name and leaves the others alone", async () => {
    const rows = await temp.sql<{ name: string }[]>`select name from apps order by slug`;
    const names = rows.map((r) => r.name);
    expect(names).toEqual([
      "My app",
      "Stock sync",
      "example.org",
      "example.net",
      "example.com",
      "Shop https://example.com",
    ]);
    expect(typed.map(nameFromAddress)).toEqual(names);
  });
});
