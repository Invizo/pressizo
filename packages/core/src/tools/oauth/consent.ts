import { clock } from "../../auth/deps";
import { jsonResponse, requireSessionMutation } from "../../auth/http";
import type { ResolvedSession } from "../../auth/sessions";
import { consume, limitOrResponse, RATE_LIMITED_MESSAGE } from "../../rate-limit/limiter";
import { GUARD_MESSAGES } from "../../rbac/authorize";
import { recordRefusal } from "../../rbac/refusals";
import {
  mayConnectTools,
  readToolSettings,
  whyNoTools,
  type ToolAccessCode,
  type ToolSettings,
} from "../access";
import {
  appNames,
  connectionByCode,
  CONNECTION_MESSAGES,
  isSelfMade,
  type ConnectionRow,
} from "../connections";
import { cleanScopes } from "../scopes";
import { codeOfResource } from "./addresses";
import {
  allowRequest,
  denyAddress,
  readToolRequest,
  viewOf,
  type ReadRequest,
  type RequestView,
} from "./authorize";
import { begin, MAX_FORM, textOf, type OAuthHttpDeps } from "./http";

/** The page that asks a member whether to allow a tool, and their answer. */

/** One member opening tools' links: each new one may make the Studio fetch a document. */
export const CLIENT_LOOKUPS = { bucket: "oauth-client-lookups", limit: 30, windowMs: 15 * 60_000 };

export const CONSENT_MESSAGES = {
  unusable: "The tool's request cannot be used any more. Start again in the tool.",
  nothingChosen: "Choose at least one thing the tool may do, or do not allow it.",
  /** Says nothing about whose connection it is, or whether there ever was one. */
  notYours: "The connection in this address has ended, or it belongs to somebody else.",
} as const;

export type Blocked = {
  kind: "blocked";
  code: "preview_read_only" | ToolAccessCode | "connection_not_yours" | "connection_paused" | "rate_limited";
  message: string;
};
export type ConsentState =
  Blocked | Exclude<ReadRequest, { kind: "ok" }> | { kind: "ask"; view: RequestView; settings: ToolSettings };

type Open = { settings: ToolSettings; connection: ConnectionRow | null };

/**
 * Whether this member may allow anything now. Asked before the tool's request is looked at, apart from the connection
 * its address names: that has to be theirs. Whoever made it for them has decided that they may have one.
 */
async function blocked(
  deps: OAuthHttpDeps,
  session: ResolvedSession,
  query: URLSearchParams,
): Promise<{ blocked: Blocked } | Open> {
  const stop = (code: Blocked["code"], message: string) => ({
    blocked: { kind: "blocked", code, message } as const,
  });
  if (session.preview) return stop("preview_read_only", GUARD_MESSAGES.previewReadOnly(session.preview.name));
  const settings = await readToolSettings(deps.db);
  const no = whyNoTools(settings);
  if (settings.access === "off") return stop(no.code, no.message);
  const code = codeOfResource(deps.appUrl, query.get("resource") ?? "");
  const connection = code ? await connectionByCode(deps.db, code, clock(deps)) : null;
  if (code && connection?.memberId !== session.member.id)
    return stop("connection_not_yours", CONSENT_MESSAGES.notYours);
  if ((!connection || isSelfMade(connection)) && !mayConnectTools(settings, session))
    return stop(no.code, no.message);
  if (connection?.pausedAt) return stop("connection_paused", CONNECTION_MESSAGES.paused);
  return { settings, connection };
}

const scopesOf = ({ connection }: Open) => connection && cleanScopes(connection.scopes);

/** What the consent page shows for a tool's link, opened by a signed-in member. */
export async function openConsent(
  deps: OAuthHttpDeps,
  session: ResolvedSession,
  query: URLSearchParams,
): Promise<ConsentState> {
  const state = await blocked(deps, session, query);
  if ("blocked" in state) return state.blocked;
  const count = await consume(deps.db, CLIENT_LOOKUPS, session.member.id, clock(deps));
  if (!count.allowed) return { kind: "blocked", code: "rate_limited", message: RATE_LIMITED_MESSAGE };
  const read = await readToolRequest(deps, query, scopesOf(state));
  if (read.kind !== "ok") return read;
  const { connection, settings } = state;
  const view = viewOf(
    read.request,
    connection && { name: connection.name, apps: await appNames(deps.db, connection.apps) },
  );
  return { kind: "ask", view, settings };
}

/**
 * POST /api/oauth/consent { query, allow, scopes }. The member's own answer, so no permission is asked for: a live
 * session, the same origin, the CSRF token, no role preview, and the workspace's setting for tools. The request is
 * read again from the start; nothing the page showed is trusted. Answers the address to open next.
 */
export async function handleConsent(deps: OAuthHttpDeps, request: Request): Promise<Response> {
  const ip = begin(deps, request);
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked.response;
  const session = checked.resolved;
  let body: Record<string, unknown> | null = null;
  try {
    body = JSON.parse((await textOf(request, MAX_FORM)) ?? "") as Record<string, unknown> | null;
  } catch {
    // Answered below.
  }
  const query = typeof body?.query === "string" ? new URLSearchParams(body.query) : null;
  const state = await blocked(deps, session, query ?? new URLSearchParams());
  if ("blocked" in state) {
    const { code, message } = state.blocked;
    await recordRefusal(deps.db, {
      session,
      permission: "tools.access",
      refusal: { ok: false, status: 403, code, message },
      what: "POST /api/oauth/consent",
      ip,
    });
    return jsonResponse(403, { error: code, message });
  }
  const limited = await limitOrResponse(deps.db, CLIENT_LOOKUPS, session.member.id, clock(deps));
  if (limited) return limited;
  const read = query ? await readToolRequest(deps, query, scopesOf(state)) : null;
  if (read?.kind !== "ok" || typeof body?.allow !== "boolean")
    return jsonResponse(400, { error: "bad_request", message: CONSENT_MESSAGES.unusable });
  if (!body.allow) return jsonResponse(200, { location: denyAddress(deps, read.request) });
  const chosen = Array.isArray(body.scopes) ? body.scopes : [];
  const location = await allowRequest(deps, session.member.id, read.request, chosen);
  return location
    ? jsonResponse(200, { location })
    : jsonResponse(400, { error: "nothing_chosen", message: CONSENT_MESSAGES.nothingChosen });
}
