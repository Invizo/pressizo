import { and, eq, isNotNull, isNull, or, type SQL } from "drizzle-orm";
import { docs } from "../db/schema";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";

/** Opens docs, for reading and for writing. */
export const DOC_PERMISSION = "marketing.docs" satisfies Permission;
/** Locks a doc of the team. */
export const DOC_LOCK_PERMISSION = "marketing.manage" satisfies Permission;

type Reader = Pick<GuardSession, "member" | "tool">;

/**
 * Docs of the team, and those this member keeps for themselves. An Owner is no exception. A connected tool
 * gets only those of the team, also when it asks for the member whose doc it is. The assistant is no tool in this
 * sense: what it changes the member has seen and applied.
 */
const reaches = (session: Reader): SQL =>
  session.tool ? isNull(docs.privateTo) : or(isNull(docs.privateTo), eq(docs.privateTo, session.member.id))!;

/**
 * The condition of every query that reads docs for somebody. What it leaves out is answered like a doc that does not
 * exist. docs/access.test.ts fails when a query goes around it.
 */
export const readableDocs = (session: Reader): SQL => and(isNull(docs.deletedAt), reaches(session))!;

/** The same for docs in the list of deleted ones. */
export const deletedReadableDocs = (session: Reader): SQL =>
  and(isNotNull(docs.deletedAt), reaches(session))!;

export const mayWriteDocs = (session: GuardSession) => effectivePermissions(session).includes(DOC_PERMISSION);
export const mayLockDocs = (session: GuardSession) =>
  effectivePermissions(session).includes(DOC_LOCK_PERMISSION);
