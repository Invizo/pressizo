import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../db/client";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { record } from "./record";

describe("activity log", () => {
  let temp: TempDatabase;
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    temp = await createTempDatabase({ migrated: true });
    const handle = createDb(temp.url, 2);
    db = handle.db;
    close = () => handle.sql.end();
  });
  afterAll(async () => {
    await close?.();
    await temp?.drop();
  });

  it("refuses UPDATE of an entry", async () => {
    await record(db, { action: "post.made_visible", targetLabel: "Sync stock levels", appSlug: "gridora" });
    await expect(temp.sql`update activity_log set action = 'edited'`).rejects.toThrow(/append-only/);
  });

  it("refuses DELETE and TRUNCATE", async () => {
    await expect(temp.sql`delete from activity_log`).rejects.toThrow(/append-only/);
    await expect(temp.sql`truncate activity_log`).rejects.toThrow(/append-only/);
    const [row] = await temp.sql<{ count: string }[]>`select count(*) from activity_log`;
    expect(Number(row?.count)).toBeGreaterThan(0);
  });

  it("stores no token from a token-bearing payload", async () => {
    await record(db, {
      action: "account.connected",
      targetLabel: "Invizo on LinkedIn",
      details: { network: "linkedin", accessToken: "AQV-secret-access", refreshToken: "AQW-secret-refresh" },
    });
    const rows = await temp.sql`select * from activity_log where action = 'account.connected'`;
    const stored = JSON.stringify(rows);
    expect(stored).toContain("linkedin");
    expect(stored).not.toContain("AQV-secret-access");
    expect(stored).not.toContain("AQW-secret-refresh");
  });
});
