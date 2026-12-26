import { buildSessionCookie } from "../auth/cookie";
import { clock, type AuthDeps } from "../auth/deps";
import { LIMITS, limitOrResponse } from "../rate-limit/limiter";
import { checkOrigin, clientIp, jsonResponse } from "../auth/http";
import type { ResolvedSession } from "../auth/sessions";
import { completeInvite, requestInviteCode } from "./accept";
import type { InviteResult, TeamActor, TeamFailure } from "./invites";
import { readText } from "../net/body";

/** Helpers shared by the team routes. The routes themselves call the guard (route-manifest.test.ts). */

/** The acting member, always by their own role and apps, never a previewed one. */
export function teamActorFrom(session: ResolvedSession, ip: string | null): TeamActor {
  return {
    memberId: session.member.id,
    roleKey: session.role.key,
    permissions: session.role.permissions,
    email: session.member.email,
    name: session.member.name,
    appScope: session.member.appScope,
    ip,
  };
}

export function failureResponse(failure: TeamFailure): Response {
  return jsonResponse(failure.status, { error: failure.code, message: failure.message });
}

export function inviteResponse(result: InviteResult, successStatus = 200): Response {
  if (!result.ok) return failureResponse(result);
  return jsonResponse(successStatus, { invite: result.invite, mailed: result.mailed });
}

// Public: the invitee has no session yet. The invite token is the credential, and a code mailed to the
// invited address finishes it. Same origin only; answers carry no information about members.

const BAD_BODY = {
  error: "bad_request",
  message: "The request could not be read. Reload the page and try again.",
};

async function bodyOf(request: Request): Promise<{ token: string; code: string } | null> {
  const text = await readText(request, 2000).catch(() => null);
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object") return null;
    const { token, code } = value as Record<string, unknown>;
    return { token: typeof token === "string" ? token : "", code: typeof code === "string" ? code : "" };
  } catch {
    return null;
  }
}

export async function handleInviteRequestCode(deps: AuthDeps, request: Request): Promise<Response> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return forbidden;
  const limited = await limitOrResponse(
    deps.db,
    LIMITS.inviteRequestIp,
    clientIp(request.headers, deps.trustProxy),
    clock(deps),
  );
  if (limited) return limited;
  const body = await bodyOf(request);
  if (!body) return jsonResponse(400, BAD_BODY);
  const result = await requestInviteCode(deps, {
    token: body.token,
    ip: clientIp(request.headers, deps.trustProxy),
  });
  if (result.status === "sent") return jsonResponse(200, { status: "sent" });
  if (result.status === "limited") {
    return jsonResponse(
      429,
      { error: "limited", message: result.message, minutesToWait: result.minutesToWait },
      { "retry-after": String(result.minutesToWait * 60) },
    );
  }
  return jsonResponse(410, { error: result.status, message: result.message });
}

export async function handleInviteAccept(deps: AuthDeps, request: Request): Promise<Response> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return forbidden;
  const limited = await limitOrResponse(
    deps.db,
    LIMITS.inviteAcceptIp,
    clientIp(request.headers, deps.trustProxy),
    clock(deps),
  );
  if (limited) return limited;
  const body = await bodyOf(request);
  if (!body) return jsonResponse(400, BAD_BODY);
  const result = await completeInvite(deps, {
    token: body.token,
    code: body.code,
    ip: clientIp(request.headers, deps.trustProxy),
    userAgent: request.headers.get("user-agent"),
  });
  if (result.ok) {
    return jsonResponse(
      200,
      { ok: true },
      { "set-cookie": buildSessionCookie(result.token, { appUrl: deps.appUrl }) },
    );
  }
  const gone = result.reason === "invalid" || result.reason === "expired";
  return jsonResponse(gone ? 410 : result.reason === "bad_code" ? 400 : 401, {
    error: result.reason,
    message: result.message,
  });
}
