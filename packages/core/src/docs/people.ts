import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { members, roles } from "../db/schema";
import { DOC_PERMISSION } from "./access";

const nameOf = sql<string>`coalesce(nullif(${members.name}, ''), ${members.email})`;
const opensDocs = sql<boolean>`coalesce(${DOC_PERMISSION} = any(${roles.permissions}), false)`;

export type DocPerson = {
  id: string;
  name: string;
  /** May open docs, so a mention reaches them. */
  reached: boolean;
};

/** The members who can be mentioned: everybody who is active. */
export async function docPeople(db: Pick<Db, "select">): Promise<DocPerson[]> {
  return db
    .select({ id: members.id, name: nameOf, reached: opensDocs })
    .from(members)
    .leftJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.status, "active"))
    .orderBy(asc(sql`lower(${nameOf})`), asc(members.id));
}

/** Of these members, the ones who can open a doc of the team. */
export async function mentionTargets(
  db: Pick<Db, "select">,
  memberIds: readonly string[],
): Promise<Set<string>> {
  if (memberIds.length === 0) return new Set();
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(inArray(members.id, [...memberIds]), eq(members.status, "active"), opensDocs));
  return new Set(rows.map((r) => r.id));
}
