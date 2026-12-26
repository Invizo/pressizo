import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { roles } from "../db/schema";
import { BUILT_IN_ROLES, PERMISSIONS } from "./permissions";

/**
 * First start: creates the starting roles. Later starts never touch them, so edits survive and a
 * deleted starting role stays deleted. Only Owner is re-asserted every time (full access, its own
 * name, every app), because it is the one fixed role and nobody may be locked out.
 */
export async function seedBuiltInRoles(db: Db): Promise<void> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(roles);
  const fresh = (row?.count ?? 0) === 0;
  for (const role of BUILT_IN_ROLES) {
    if (role.key === "owner") continue;
    if (!fresh) continue;
    await db
      .insert(roles)
      .values({ builtInKey: role.key, name: role.name, permissions: [...role.permissions] })
      .onConflictDoNothing();
  }
  await db
    .insert(roles)
    .values({ builtInKey: "owner", name: "Owner", permissions: [...PERMISSIONS], appScope: null })
    .onConflictDoUpdate({
      target: roles.builtInKey,
      set: { name: "Owner", permissions: [...PERMISSIONS], appScope: null, updatedAt: sql`now()` },
    });
}
