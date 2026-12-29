import { isIP } from "node:net";
import { buildSessionCookie, clearSessionCookie, readSessionCookie } from "./cookie";
import { csrfTokenIsValid, isSameOrigin, SAFE_METHODS } from "./csrf";
import { clock, type AuthDeps } from "./deps";
import { requestCode, verifyCode, type RequestResult, type VerifyFailure } from "./signin";
import { record } from "../activity/record";
import { LIMITS, limitOrResponse } from "../rate-limit/limiter";
import { GUARD_MESSAGES, type GuardSession } from "../rbac/authorize";
import { and, eq } from "drizzle-orm";
import { members, sessions } from "../db/schema";
import {
  lookupSession,
  revokeAllSessions,
  revokeSession,
  signOutSession,
  type ResolvedSession,
} from "./sessions";
import { readText } from "../net/body";

/**
 * Request handlers for the sign-in routes, written against the standard Request and Response
 * so they are tested without a server. The files under apps/web/src/app/api/auth are thin wrappers.
 */

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

/** false: no proxy. true: ours, which adds to X-Forwarded-For. A name: the header a service in front of ours writes. */
export type ProxyTrust = boolean | string;

export const proxyTrust = (cfg: {
  TRUST_PROXY: boolean;
  CLIENT_IP_HEADER?: string | undefined;
}): ProxyTrust => (cfg.TRUST_PROXY && cfg.CLIENT_IP_HEADER ? cfg.CLIENT_IP_HEADER : cfg.TRUST_PROXY);

/**
 * The caller's address. X-Forwarded-For is believed only behind a proxy (TRUST_PROXY); the last entry is the one our
 * proxy added. With CLIENT_IP_HEADER only that header counts: the last entry would then be the address of the service in
 * front, and one count for all visitors would let a single one lock out everybody.
 */
export function clientIp(headers: Headers, trustProxy: ProxyTrust): string | null {
  if (!trustProxy) return null;
  if (typeof trustProxy === "string") {
    const named = headers.get(trustProxy)?.trim() ?? "";
    return isIP(named) ? named : null;
  }
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").at(-1)?.trim();
  return last ? last.slice(0, 64) : null;
}

export const FORBIDDEN_MESSAGE =
  "This request did not come from the Studio, so it was refused. Reload the page and try again.";

/** Cross-site request forgery check for requests that do not need a session (sign-in itself). */
export function checkOrigin(deps: AuthDeps, request: Request): Response | null {
  if (SAFE_METHODS.has(request.method)) return null;
  if (isSameOrigin(request.headers, deps.appUrl)) return null;
  return jsonResponse(403, { error: "forbidden", message: FORBIDDEN_MESSAGE });
}

/**
 * For a state-changing request by a signed-in member: same origin, a live session,
 * and the session's CSRF token in X-CSRF-Token. Returns the session or the refusal to send.
 */
export async function requireSessionMutation(
  deps: AuthDeps,
  request: Request,
): Promise<{ resolved: ResolvedSession } | { response: Response }> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return { response: forbidden };
  const resolved = await lookupSession(deps, readSessionCookie(request.headers.get("cookie")));
  if (!resolved) {
    return {
      response: jsonResponse(401, { error: "signed_out", message: "You are signed out. Sign in again." }),
    };
  }
  if (!csrfTokenIsValid(resolved.session.csrfSecret, request.headers.get("x-csrf-token"))) {
    return { response: jsonResponse(403, { error: "forbidden", message: FORBIDDEN_MESSAGE }) };
  }
  return { resolved };
}

export async function handleSignOut(deps: AuthDeps, request: Request): Promise<Response> {
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked.response;
  await signOutSession(deps, checked.resolved, clientIp(request.headers, deps.trustProxy));
  return jsonResponse(200, { ok: true }, { "set-cookie": clearSessionCookie({ appUrl: deps.appUrl }) });
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await readText(request, 2_000);
    if (text === null) return null;
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export const str = (value: unknown): string => (typeof value === "string" ? value.slice(0, 320) : "");

export const BAD_BODY = {
  error: "bad_request",
  message: "The request could not be read. Reload the page and try again.",
};

/** The answer to a request for an emailed code. */
export function codeRequestResponse(result: RequestResult): Response {
  if (result.status === "invalid") return jsonResponse(400, { error: "invalid", message: result.message });
  if (result.status === "sent") return jsonResponse(200, { status: "sent" });
  return jsonResponse(
    429,
    { error: result.status, message: result.message, minutesToWait: result.minutesToWait },
    { "retry-after": String(result.minutesToWait * 60) },
  );
}

/** The answer to a code or password that did not work. */
export function failureResponse(result: VerifyFailure): Response {
  if (result.reason === "locked") {
    return jsonResponse(
      429,
      { error: "locked", message: result.message, minutesToWait: result.minutesToWait },
      { "retry-after": String((result.minutesToWait ?? 15) * 60) },
    );
  }
  const status = { invalid: 400, waiting: 403, no_access: 403, wrong: 401, expired: 401, void: 401 };
  return jsonResponse(status[result.reason], { error: result.reason, message: result.message });
}

export const signedInResponse = (deps: AuthDeps, token: string, body: Record<string, unknown> = {}) =>
  jsonResponse(
    200,
    { ok: true, ...body },
    { "set-cookie": buildSessionCookie(token, { appUrl: deps.appUrl }) },
  );

/** Public: anyone may ask for a code. The answer never says whether the address belongs to a member. */
export async function handleRequestCode(deps: AuthDeps, request: Request): Promise<Response> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return forbidden;
  const body = await readJson(request);
  if (!body) return jsonResponse(400, BAD_BODY);
  const outcome = await requestCode(deps, {
    email: str(body.email),
    ip: clientIp(request.headers, deps.trustProxy),
  });
  void outcome.settled;
  return codeRequestResponse(outcome.result);
}

/** Public: exchanges an emailed code for a session cookie. */
export async function handleVerifyCode(deps: AuthDeps, request: Request): Promise<Response> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return forbidden;
  const limited = await limitOrResponse(
    deps.db,
    LIMITS.verifyCodeIp,
    clientIp(request.headers, deps.trustProxy),
    clock(deps),
  );
  if (limited) return limited;
  const body = await readJson(request);
  if (!body) return jsonResponse(400, BAD_BODY);
  const outcome = await verifyCode(deps, {
    email: str(body.email),
    code: str(body.code),
    ip: clientIp(request.headers, deps.trustProxy),
    userAgent: request.headers.get("user-agent"),
  });
  void outcome.settled;
  const { result } = outcome;
  return result.ok ? signedInResponse(deps, result.token) : failureResponse(result);
}

async function recordRevoked(
  deps: AuthDeps,
  by: Pick<GuardSession, "member">,
  targetId: string | null,
  ip: string | null,
  details: Record<string, unknown>,
) {
  await record(deps.db, {
    action: "signin.session_revoked",
    memberId: by.member.id,
    actorEmail: by.member.email,
    actorName: by.member.name,
    targetType: "session",
    targetId,
    ip,
    details,
  });
}

/** A role preview changes nothing, the member's own sessions included. Leaving it and signing out still work. */
export function refusedInPreview({ preview }: ResolvedSession): Response | null {
  if (!preview) return null;
  return jsonResponse(403, {
    error: "preview_read_only",
    message: GUARD_MESSAGES.previewReadOnly(preview.name),
  });
}

/** Signs one of the member's sessions out. False for one that is not theirs. */
export async function signOutOwn(
  deps: AuthDeps,
  by: Pick<GuardSession, "member">,
  sessionId: string,
  current: string | null,
  ip: string | null,
): Promise<boolean> {
  const [target] = /^[0-9a-f-]{36}$/i.test(sessionId)
    ? await deps.db
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.id, sessionId), eq(sessions.memberId, by.member.id)))
    : [];
  if (!target) return false;
  await revokeSession(deps, target.id);
  await recordRevoked(deps, by, target.id, ip, { current: target.id === current });
  return true;
}

/** Signs the member out everywhere but in the browser with this session. */
export async function signOutOthers(
  deps: AuthDeps,
  by: Pick<GuardSession, "member">,
  current: string,
  ip: string | null,
): Promise<number> {
  const revoked = await revokeAllSessions(deps, by.member.id, current);
  await recordRevoked(deps, by, null, ip, { revoked, scope: "all other sessions" });
  return revoked;
}

/** Signs one of the caller's own sessions out. Another member's session answers 404. */
export async function handleRevokeSession(deps: AuthDeps, request: Request): Promise<Response> {
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked.response;
  const { resolved } = checked;
  const refused = refusedInPreview(resolved);
  if (refused) return refused;
  const body = await readJson(request);
  const sessionId = body ? str(body.sessionId) : "";
  const ip = clientIp(request.headers, deps.trustProxy);
  if (!(await signOutOwn(deps, resolved, sessionId, resolved.session.id, ip))) {
    return jsonResponse(404, {
      error: "not_found",
      message: "That session was not found. It may already be signed out.",
    });
  }
  return jsonResponse(
    200,
    { ok: true },
    sessionId === resolved.session.id ? { "set-cookie": clearSessionCookie({ appUrl: deps.appUrl }) } : {},
  );
}

/** "Sign out of all other sessions": every session of the caller except this one stops working at once. */
export async function handleRevokeOtherSessions(deps: AuthDeps, request: Request): Promise<Response> {
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked.response;
  const { resolved } = checked;
  const refused = refusedInPreview(resolved);
  if (refused) return refused;
  const ip = clientIp(request.headers, deps.trustProxy);
  const revoked = await signOutOthers(deps, resolved, resolved.session.id, ip);
  return jsonResponse(200, { ok: true, revoked });
}

/** Saves the member's theme choice (light, dark or system) so it follows them to every browser. */
export async function handleSetTheme(deps: AuthDeps, request: Request): Promise<Response> {
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked.response;
  const body = await readJson(request);
  const theme = body ? str(body.theme) : "";
  if (theme !== "light" && theme !== "dark" && theme !== "system") {
    return jsonResponse(400, { error: "bad_request", message: "Choose light, dark or system." });
  }
  await setOwnTheme(deps, checked.resolved, theme);
  return jsonResponse(200, { ok: true });
}

export const THEMES = ["light", "dark", "system"] as const;
/** Null until the member has chosen one: their device decides then. */
export async function ownTheme(
  deps: AuthDeps,
  { member }: Pick<GuardSession, "member">,
): Promise<string | null> {
  const [row] = await deps.db.select({ theme: members.theme }).from(members).where(eq(members.id, member.id));
  return row?.theme ?? null;
}
export const setOwnTheme = async (
  deps: AuthDeps,
  { member }: Pick<GuardSession, "member">,
  theme: (typeof THEMES)[number],
): Promise<void> => {
  await deps.db.update(members).set({ theme }).where(eq(members.id, member.id));
};
