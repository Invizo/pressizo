import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import {
  authorize,
  type AuthorizeOptions,
  type AuthorizeResult,
  type Refusal,
} from "@studio/core/rbac/authorize";
import {
  guardRequest as coreGuardRequest,
  type GuardOptions,
  type GuardOutcome,
} from "@studio/core/rbac/guard";
import { PERMISSION_INFO, type Permission } from "@studio/core/rbac/permissions";
import { recordRefusal } from "@studio/core/rbac/refusals";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@studio/core/db/client";
import { authDeps } from "./auth";
import { currentSession } from "./session";

/**
 * The only way a route handler, server action or page checks a permission in this app.
 * tools: apps/web/src/lib/route-manifest.test.ts fails when a route or action does not use one of these.
 */

/** Route handlers: `const g = await guardRequest(request, "blog.write", { app }); if (!g.ok) return g.response;` */
export function guardRequest(
  request: Request,
  permission: Permission | readonly [Permission, ...Permission[]],
  options: GuardOptions = {},
): Promise<GuardOutcome> {
  return coreGuardRequest(authDeps(), request, permission, options);
}

export type ActionGuard = { ok: true; session: ResolvedSession } | { ok: false; refusal: Refusal };

/**
 * Server actions: `const g = await guardAction("blog.write", { app }); if (!g.ok) return { error: g.refusal.message };`
 * Next checks the Origin of an action itself; the session and permission are checked here.
 */
export async function guardAction(
  permission: Permission,
  options: AuthorizeOptions & { /** Shown in the activity log: the action's name. */ label?: string } = {},
): Promise<ActionGuard> {
  const session = await currentSession();
  const result = authorize(session, permission, { mutation: true, ...options });
  if (!result.ok) {
    await recordRefusal(db(), {
      session,
      permission,
      refusal: result,
      app: options.app ?? null,
      what: `action ${options.label ?? "(unnamed)"}`,
      ip: await requestIp(),
    });
    return { ok: false, refusal: result };
  }
  return { ok: true, session: session! };
}

export type PageGuard =
  { ok: true; session: ResolvedSession } | { ok: false; session: ResolvedSession; missing: string };

/** Pages: signed out goes to sign-in; a member without any of the permissions gets `ok: false` to render a denied state. */
export async function guardPage(
  anyOf?: readonly Permission[],
  /** The page's path, for the activity log when the member is refused. */
  path = "(page)",
): Promise<PageGuard> {
  const session = await currentSession();
  if (!session) redirect("/sign-in");
  if (!anyOf || anyOf.length === 0) return { ok: true, session };
  const results: AuthorizeResult[] = anyOf.map((p) => authorize(session, p, { mutation: false }));
  if (results.some((r) => r.ok)) return { ok: true, session };
  const first = anyOf[0]!;
  const refusal = results.find((r) => !r.ok);
  if (refusal && !refusal.ok) {
    await recordRefusal(db(), {
      session,
      permission: anyOf.join(" or "),
      refusal,
      what: `GET ${path}`,
      ip: await requestIp(),
    });
  }
  return {
    ok: false,
    session,
    missing: PERMISSION_INFO.find((p) => p.key === first)?.label ?? first,
  };
}

export async function requestIp(): Promise<string | null> {
  return clientIp(await headers(), authDeps().trustProxy);
}
