import { jsonResponse, requireSessionMutation } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { acceptRequestId, enterRequest } from "@studio/core/logging/context";
import { LIMITS, limitOrResponse } from "@studio/core/rate-limit/limiter";
import { GUARD_MESSAGES } from "@studio/core/rbac/authorize";
import { recordRefusal } from "@studio/core/rbac/refusals";
import { mayConnectTools, readToolSettings, whyNoTools } from "@studio/core/tools/access";
import type { ConnectionActor, ConnectionFailure } from "@studio/core/tools/connections";
import type { EndReach, ToolActor } from "@studio/core/tools/tokens";
import { authDeps } from "./auth";
import { toolActor } from "./tools";

export type ToolMember =
  | {
      ok: true;
      session: ResolvedSession;
      actor: ToolActor;
      /** The same member for tools/connections.ts, which asks what their role allows. */
      acting: ConnectionActor;
      /** Whose tokens and connected apps they may end. */
      reach: EndReach;
    }
  | { ok: false; response: Response };

/**
 * A signed-in member changing access tokens, connected apps and connections from the browser: same origin, a live
 * session and its CSRF token. Nobody needs a permission for their own. "workspace.tools" reaches the other members',
 * and never while previewing a role.
 */
export async function toolMember(request: Request): Promise<ToolMember> {
  enterRequest(acceptRequestId(request.headers.get("x-request-id")));
  const deps = authDeps();
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return { ok: false, response: checked.response };
  const session = checked.resolved;
  const limited = await limitOrResponse(deps.db, LIMITS.memberChanges, session.member.id);
  if (limited) return { ok: false, response: limited };
  const actor = toolActor(session, request);
  const role = session.preview ? { ...session.role, permissions: [] } : session.role;
  return {
    ok: true,
    session,
    actor,
    acting: { session: { member: session.member, role }, ip: actor.ip },
    reach: {
      everyone: role.permissions.includes("workspace.tools"),
      exceptOwners: !role.permissions.includes("workspace.setup"),
    },
  };
}

/** The refusal for a change while previewing another role, or null. */
export function refusePreview(session: ResolvedSession): Response | null {
  return session.preview
    ? jsonResponse(403, {
        error: "preview_read_only",
        message: GUARD_MESSAGES.previewReadOnly(session.preview.name),
      })
    : null;
}

/** The refusal for giving a tool access now, or null: not in a role preview, and only while the workspace allows it. */
export async function refuseConnecting(session: ResolvedSession): Promise<Response | null> {
  const preview = refusePreview(session);
  if (preview) return preview;
  const settings = await readToolSettings(authDeps().db);
  if (mayConnectTools(settings, session)) return null;
  const { code, message } = whyNoTools(settings);
  return jsonResponse(403, { error: code, message });
}

/** The answer of a route for connections. A 403 is recorded, like every refusal of a permission. */
export async function connectionAnswer(
  request: Request,
  { session, ip }: ConnectionActor,
  result: ({ ok: true } & Record<string, unknown>) | ConnectionFailure,
  status = 200,
): Promise<Response> {
  if (result.ok) return jsonResponse(status, result);
  if (result.status === 403)
    await recordRefusal(authDeps().db, {
      session,
      permission: "workspace.tools",
      refusal: { ok: false, status: 403, code: result.code, message: result.message },
      what: `${request.method} ${new URL(request.url).pathname}`,
      ip,
    });
  return jsonResponse(result.status, { error: result.code, message: result.message, field: result.field });
}
