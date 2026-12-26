import { clientIp, jsonResponse, requireSessionMutation } from "../auth/http";
import { readSessionCookie } from "../auth/cookie";
import { clock, type AuthDeps } from "../auth/deps";
import { acceptRequestId, enterRequest } from "../logging/context";
import { logger } from "../logging/logger";
import { LIMITS, limitOrResponse } from "../rate-limit/limiter";
import { lookupSession, type ResolvedSession } from "../auth/sessions";
import { SAFE_METHODS } from "../auth/csrf";
import { authorize, type AuthorizeOptions, type Refusal } from "./authorize";
import type { Permission } from "./permissions";
import { recordRefusal } from "./refusals";

export type GuardOptions = Omit<AuthorizeOptions, "mutation"> & {
  /** Defaults to "the method is not GET, HEAD or OPTIONS". */
  mutation?: boolean;
};

export type GuardOutcome = { ok: true; session: ResolvedSession } | { ok: false; response: Response };

export function refusalResponse(refusal: Refusal): Response {
  return jsonResponse(refusal.status, { error: refusal.code, message: refusal.message });
}

/**
 * The guard for route handlers. Same origin and CSRF token for changes, a live session,
 * then authorize(). Returns the session to act on, or the Response to send. With several permissions, holding one of
 * them is enough; the service behind the route then decides what each one reaches.
 */
export async function guardRequest(
  deps: AuthDeps,
  request: Request,
  permission: Permission | readonly [Permission, ...Permission[]],
  options: GuardOptions = {},
): Promise<GuardOutcome> {
  const anyOf = typeof permission === "string" ? ([permission] as const) : permission;
  const mutation = options.mutation ?? !SAFE_METHODS.has(request.method);
  // From here on, log lines and rows written by this request carry the ID the proxy gave it.
  enterRequest(acceptRequestId(request.headers.get("x-request-id")));
  let session: ResolvedSession | null;
  if (mutation) {
    const checked = await requireSessionMutation(deps, request);
    if ("response" in checked) return { ok: false, response: checked.response };
    session = checked.resolved;
    const limited = await limitOrResponse(
      deps.db,
      LIMITS.memberChanges,
      checked.resolved.member.id,
      clock(deps),
    );
    if (limited) return { ok: false, response: limited };
  } else {
    session = await lookupSession(deps, readSessionCookie(request.headers.get("cookie")));
  }
  const results = anyOf.map((p) => authorize(session, p, { ...options, mutation }));
  const result = results.find((r) => r.ok) ?? results[0]!;
  if (!result.ok) {
    const needed = anyOf.join(" or ");
    // Every route that uses this guard logs its refusals here, so no route has to remember to.
    await recordRefusal(deps.db, {
      session,
      permission: needed,
      refusal: result,
      app: options.app ?? null,
      what: `${request.method} ${new URL(request.url).pathname}`,
      ip: clientIp(request.headers, deps.trustProxy),
    });
    logger().warn(
      {
        event: "request.refused",
        status: result.status,
        permission: needed,
        path: new URL(request.url).pathname,
      },
      "request refused",
    );
    return { ok: false, response: refusalResponse(result) };
  }
  return { ok: true, session: session! };
}

export { clientIp };
