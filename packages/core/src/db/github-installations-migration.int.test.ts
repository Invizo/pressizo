import { rm } from "node:fs/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { migrationsBefore } from "../testing/older-migrations";
import { migrationsFolder } from "./migrations";

describe("updating a Studio from before installations were approved", () => {
  let db: TempDatabase;
  let older: string;
  beforeEach(async () => {
    db = await createTempDatabase({ migrated: false });
    older = await migrationsBefore("github_installations");
    await migrate(drizzle(db.sql), { migrationsFolder: older });
  });
  afterEach(async () => {
    await db?.drop();
    await rm(older, { recursive: true, force: true });
  });

  const connected = (status: string) =>
    db.sql`insert into repo_connection (id, installation_id, owner, repo, branch, status)
      values (1, '1001', 'example-org', 'example-store', 'main', ${status})`;
  const update = async () => {
    await migrate(drizzle(db.sql), { migrationsFolder });
    return db.sql`select installation_id, account_login, status from github_installations`;
  };

  it.each(["connected", "error"])("approves the installation of a repository that is %s", async (status) => {
    await connected(status);
    expect([...(await update())]).toEqual([
      { installation_id: "1001", account_login: "example-org", status: "approved" },
    ]);
  });

  it("approves nothing for a lost connection or when none exists", async () => {
    await connected("disconnected");
    expect([...(await update())]).toEqual([]);
  });
});
