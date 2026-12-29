import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { members, roles } from "../db/schema";
import { effectiveScope } from "../rbac/scope";
import { TASK_PERMISSION } from "./access";

export type TaskPerson = { id: string; name: string };

/** Who can open the tasks of a project of this app, and so can be given one. */
export async function taskPeople(db: Pick<Db, "select">, appSlug: string | null): Promise<TaskPerson[]> {
  const name = sql<string>`coalesce(nullif(${members.name}, ''), ${members.email})`;
  const rows = await db
    .select({ id: members.id, name, own: members.appScope, role: roles.appScope })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(members.status, "active"), sql`${TASK_PERMISSION} = any(${roles.permissions})`))
    .orderBy(asc(sql`lower(${name})`), asc(members.id));
  return rows
    .filter((r) => appSlug === null || (effectiveScope(r.own, r.role)?.includes(appSlug) ?? true))
    .map(({ id, name }) => ({ id, name }));
}

/** The people a text names with "@" and their name. Of "@Ben Carter", Ben Carter is meant and not Ben. */
export function mentioned(text: string, people: readonly TaskPerson[]): string[] {
  const byLength = [...people].sort((a, b) => b.name.length - a.name.length);
  const low = text.toLowerCase();
  const found = new Set<string>();
  for (let at = low.indexOf("@"); at >= 0; at = low.indexOf("@", at + 1)) {
    const rest = low.slice(at + 1);
    const hit = byLength.find(
      (p) => rest.startsWith(p.name.toLowerCase()) && !/^[\p{L}\p{N}_]/u.test(rest.slice(p.name.length)),
    );
    // Two members can have the same name. Both look, rather than the wrong one.
    if (hit) for (const p of people) if (p.name.toLowerCase() === hit.name.toLowerCase()) found.add(p.id);
  }
  return [...found];
}
