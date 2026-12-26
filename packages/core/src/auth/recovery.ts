import { and, asc, eq } from "drizzle-orm";
import { record } from "../activity/record";
import { members, roles } from "../db/schema";
import { issueCode } from "./codes";
import { clock, type AuthDeps } from "./deps";
import { CODE_TTL_MS } from "./policy";

export type RecoveryCode = { email: string; code: string; expiresAt: Date };

/**
 * A sign-in code for the Owner that is shown on the server console instead of being emailed, for the
 * day mail does not work. It is an ordinary sign-in code (6 digits, hashed, 10 minutes, single use,
 * voids earlier codes), so it goes through the same checks. It is not counted against the hourly
 * request limit, so a locked-out Owner can still recover. Run only by someone with a server shell.
 */
export async function issueRecoveryCode(deps: AuthDeps): Promise<RecoveryCode> {
  const now = clock(deps);
  const [owner] = await deps.db
    .select({ id: members.id, email: members.email, name: members.name })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(roles.builtInKey, "owner"), eq(members.status, "active")))
    .orderBy(asc(members.createdAt))
    .limit(1);
  if (!owner) throw new Error("No active Owner exists, so there is nobody to recover.");

  const code = await issueCode(deps, "sign-in", owner.email);
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await record(deps.db, {
    action: "signin.recovery_code_issued",
    memberId: owner.id,
    actorEmail: owner.email,
    actorName: owner.name,
    ip: null,
    details: { source: "server console" },
  });
  return { email: owner.email, code, expiresAt };
}
