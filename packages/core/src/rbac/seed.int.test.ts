import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../db/client";
import { roles } from "../db/schema";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { BUILT_IN_ROLES, PERMISSIONS } from "./permissions";
import { seedBuiltInRoles } from "./seed";

describe("seedBuiltInRoles", () => {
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

  it("stores the six starting roles with the spec's permissions", async () => {
    await seedBuiltInRoles(db);
    const rows = await db.select().from(roles);
    const seeded = Object.fromEntries(rows.map((r) => [r.builtInKey, [...r.permissions].sort()]));
    const expected = Object.fromEntries(BUILT_IN_ROLES.map((r) => [r.key, [...r.permissions].sort()]));
    expect(seeded).toEqual(expected);
  });

  it("keeps an edit made to a starting role when the Studio starts again", async () => {
    await db
      .update(roles)
      .set({ permissions: ["blog.view"], name: "Section editor" })
      .where(eq(roles.builtInKey, "editor"));
    await seedBuiltInRoles(db);
    await seedBuiltInRoles(db);
    const rows = await db.select().from(roles);
    expect(rows).toHaveLength(6);
    const editor = rows.find((r) => r.builtInKey === "editor")!;
    expect(editor.permissions).toEqual(["blog.view"]);
    expect(editor.name).toBe("Section editor");
  });

  it("does not bring back a starting role that was deleted", async () => {
    await db.delete(roles).where(eq(roles.builtInKey, "viewer"));
    await seedBuiltInRoles(db);
    const rows = await db.select().from(roles);
    expect(rows.some((r) => r.builtInKey === "viewer")).toBe(false);
    expect(rows).toHaveLength(5);
  });

  it("puts Owner back to full access and its own name, always", async () => {
    await db
      .update(roles)
      .set({ permissions: ["blog.view"], name: "Boss", appScope: ["gridora"] })
      .where(eq(roles.builtInKey, "owner"));
    await seedBuiltInRoles(db);
    const [owner] = await db.select().from(roles).where(eq(roles.builtInKey, "owner"));
    expect([...owner!.permissions].sort()).toEqual([...PERMISSIONS].sort());
    expect(owner!.name).toBe("Owner");
    expect(owner!.appScope).toBeNull();
  });

  it("creates a missing Owner even when other roles exist", async () => {
    await db.delete(roles).where(eq(roles.builtInKey, "owner"));
    await seedBuiltInRoles(db);
    const [owner] = await db.select().from(roles).where(eq(roles.builtInKey, "owner"));
    expect(owner).toBeDefined();
  });
});
