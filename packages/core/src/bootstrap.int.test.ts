import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "./db/client";
import { activityLog, members, roles } from "./db/schema";
import { bootstrap } from "./bootstrap";
import { createTempDatabase, type TempDatabase } from "./testing/database";

describe("bootstrap", () => {
  let temp: TempDatabase | undefined;
  let db: Db;
  let close: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    await close?.();
    await temp?.drop();
    temp = await createTempDatabase({ migrated: true });
    const handle = createDb(temp.url, 4);
    db = handle.db;
    close = () => handle.sql.end();
  });
  afterAll(async () => {
    await close?.();
    await temp?.drop();
  });

  async function people() {
    const rows = await db
      .select({ email: members.email, role: roles.builtInKey })
      .from(members)
      .innerJoin(roles, (await import("drizzle-orm")).eq(members.roleId, roles.id));
    return rows;
  }

  it("creates the Owner on first start against an empty database, and no one else", async () => {
    const result = await bootstrap(db, { ownerEmail: "Owner@Example.com" });
    expect(result.ownerCreated).toBe(true);
    expect(await people()).toEqual([{ email: "owner@example.com", role: "owner" }]);
    const log = await db.select().from(activityLog);
    expect(log.map((e) => e.action)).toEqual(["member.owner_created"]);
  });

  it("creates nothing new on a second start", async () => {
    await bootstrap(db, { ownerEmail: "owner@example.com" });
    const second = await bootstrap(db, { ownerEmail: "owner@example.com" });
    expect(second.ownerCreated).toBe(false);
    expect(await people()).toHaveLength(1);
    expect(await db.select().from(roles)).toHaveLength(6);
  });

  it("does not add a second Owner when the address changes after people exist", async () => {
    await bootstrap(db, { ownerEmail: "owner@example.com" });
    const result = await bootstrap(db, { ownerEmail: "someone-else@example.com" });
    expect(result.ownerCreated).toBe(false);
    expect(await people()).toEqual([{ email: "owner@example.com", role: "owner" }]);
  });

  it("creates exactly one Owner when two instances start at the same time", async () => {
    const results = await Promise.all([
      bootstrap(db, { ownerEmail: "owner@example.com" }),
      bootstrap(db, { ownerEmail: "owner@example.com" }),
    ]);
    expect(results.filter((r) => r.ownerCreated)).toHaveLength(1);
    expect(await people()).toHaveLength(1);
  });

  it("seeds roles but creates no one when no owner address is set", async () => {
    const result = await bootstrap(db, { ownerEmail: undefined });
    expect(result.ownerCreated).toBe(false);
    expect(await people()).toHaveLength(0);
    expect(await db.select().from(roles)).toHaveLength(6);
  });
});
