import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { members, roles } from "../db/schema";

/** An active member as the pages for connections need them: whose role allows what, and which apps they reach. */
export type ToolPerson = {
  id: string;
  name: string;
  email: string;
  appScope: string[] | null;
  role: { id: string; name: string; isOwner: boolean; permissions: string[] };
};

/** Everyone a connection can be made for, by name. The page asks for "workspace.tools" or "workspace.setup" first. */
export async function listToolPeople(db: Pick<Db, "select">): Promise<ToolPerson[]> {
  const rows = await db
    .select({
      id: members.id,
      name: members.name,
      email: members.email,
      appScope: members.appScope,
      role: { id: roles.id, name: roles.name, key: roles.builtInKey, permissions: roles.permissions },
    })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.status, "active"))
    .orderBy(asc(members.email));
  return rows
    .map(({ role: { key, ...role }, ...person }) => ({
      ...person,
      role: { ...role, isOwner: key === "owner" },
    }))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}
