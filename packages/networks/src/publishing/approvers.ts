import { members, roles } from "@studio/core/db/schema";
import { effectiveScope } from "@studio/core/rbac/scope";
import { eq } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import type { PublishDeps } from "./types";

/** Active members who may approve a post: they hold "approve or send back" and can see every account on it. */
export async function approversOf(deps: PublishDeps, accountIds: string[]) {
  const db = deps.media.db;
  const rows = await db
    .select({
      id: members.id,
      email: members.email,
      scope: members.appScope,
      roleScope: roles.appScope,
      permissions: roles.permissions,
    })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.status, "active"));
  const out: { id: string; email: string }[] = [];
  for (const r of rows) {
    if (!r.permissions.includes("social.approve")) continue;
    const scope = effectiveScope(r.scope, r.roleScope);
    if (scope !== null) {
      const visible = new Set((await listAccounts(deps.accounts, scope)).map((a) => a.id));
      if (accountIds.some((id) => !visible.has(id))) continue;
    }
    out.push({ id: r.id, email: r.email });
  }
  return out;
}
