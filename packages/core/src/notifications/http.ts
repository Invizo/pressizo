import { jsonResponse, requireSessionMutation } from "../auth/http";
import { readSessionCookie } from "../auth/cookie";
import type { AuthDeps } from "../auth/deps";
import { lookupSession } from "../auth/sessions";
import { listNotices, markRead, unreadCount } from "./notify";
import { readJsonBody } from "../rbac/roles-http";

/**
 * GET: the signed-in member's own notices and unread count. Nobody else's are ever returned. An open page asks for
 * them by itself, so this does not count as using the session: one left open still ends when it is idle.
 */
export async function handleListNotices(deps: AuthDeps, request: Request): Promise<Response> {
  const resolved = await lookupSession(deps, readSessionCookie(request.headers.get("cookie")), {
    touch: false,
  });
  if (!resolved)
    return jsonResponse(401, { error: "signed_out", message: "You are signed out. Sign in again." });
  const [items, unread] = await Promise.all([
    listNotices(deps.db, resolved.member.id),
    unreadCount(deps.db, resolved.member.id),
  ]);
  return jsonResponse(200, {
    unread,
    items: items.map((n) => ({ ...n, createdAt: n.createdAt.toISOString() })),
  });
}

/** POST { id? }: marks one notice, or all, as read for the signed-in member. */
export async function handleMarkNoticesRead(deps: AuthDeps, request: Request): Promise<Response> {
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked.response;
  const body = await readJsonBody(request);
  const id = typeof body.id === "string" && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : undefined;
  await markRead(deps.db, checked.resolved.member.id, id);
  return jsonResponse(200, { ok: true });
}
