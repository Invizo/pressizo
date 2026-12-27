import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { members, roles } from "../db/schema";
import type { GuardSession } from "./authorize";
import { effectiveScope } from "./scope";

/**
 * What a member may do now, for work the Studio does for them while they are not signed in. Null once they are
 * suspended or removed. `memberId` comes from a row the Studio wrote for that member, never from a request.
 */
export async function memberSession(db: Pick<Db, "select">, memberId: string): Promise<GuardSession | null> {
  const [row] = await db
    .select({ member: members, role: roles })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(members.id, memberId), eq(members.status, "active")));
  if (!row) return null;
  const { member, role } = row;
  return {
    member: {
      id: member.id,
      email: member.email,
      name: member.name,
      appScope: effectiveScope(member.appScope, role.appScope),
    },
    role: { id: role.id, key: role.builtInKey, name: role.name, permissions: role.permissions },
    preview: null,
  };
}
