import { clientIp } from "../auth/http";
import { clock, type AuthDeps } from "../auth/deps";
import { acceptRequestId, enterRequest, setVia, type Via } from "../logging/context";
import { logger } from "../logging/logger";
import { consume, LIMITS, RATE_LIMITED_MESSAGE, type LimitRule } from "../rate-limit/limiter";
import { authorize, GUARD_MESSAGES, type GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { recordRefusal } from "../rbac/refusals";
import {
  mayConnectTools,
  readToolSettings,
  whyNoTools,
  type ToolAccessCode,
  type ToolSettings,
} from "./access";
import { bearerToken, narrow, noteUse, resolveBearer, type BearerSession, type Credential } from "./bearer";
import { CONNECTION_MESSAGES } from "./connections";
import { neededScopes, SCOPE_TEXT, type ActionScope, type DataScope, type ToolScope } from "./scopes";

/**
 * The guard for connected tools (MCP and the REST API). `guardTool` answers who is calling and whether tools are
 * allowed at all; `mayRun` answers whether that caller may run one operation. The browser's session cookie is never
 * read here, and a bearer token is never read by `guardRequest`, so neither opens the other's addresses.
 */

export type ToolCaller = {
  /** Already narrowed: what the services see. */
  session: GuardSession;
  credential: Credential;
  settings: ToolSettings;
  via: Via;
  ip: string | null;
  /** The browser the member sits at. Only the assistant has one. */
  sessionId?: string | null;
};

export type ToolRefusal = {
  status: 401 | 403 | 404 | 429 | 503;
  code:
    | "signed_out"
    | ToolAccessCode
    | "connection_paused"
    | "tools_read_only"
    | "publishing_off"
    | "insufficient_scope"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "unavailable";
  message: string;
  /** For `insufficient_scope`: what the tool has to ask the member for. */
  scope?: ToolScope;
  retryAfterSeconds?: number;
};

export type ToolOutcome = { ok: true; caller: ToolCaller } | { ok: false; refusal: ToolRefusal };

export const TOOL_MESSAGES = {
  signedOut:
    "This call needs an access token or a connected app of this Studio. The token is missing, has ended or was revoked.",
  readOnly: 'The setting "Only reading" is on in this Studio, so tools cannot change anything.',
  publishingOff:
    'The setting "Allow publishing" is off in this Studio, so tools cannot change what the public sees. Do it in the Studio, or ask an Owner to change the setting.',
  scope: (scope: ToolScope) =>
    `This needs the scope "${scope}" (${SCOPE_TEXT[scope].label}), which this tool was not given.`,
  unavailable: "The limit on calls could not be checked, so the call was refused. Try again.",
} as const;

export const RETRY_LATER = RATE_LIMITED_MESSAGE;

/** Counts one call. A counter that cannot be written refuses the call: tools can wait, unlike a person at a form. */
async function limit(deps: AuthDeps, rule: LimitRule, key: string): Promise<ToolRefusal | null> {
  try {
    const result = await consume(deps.db, rule, key, clock(deps));
    return result.allowed
      ? null
      : {
          status: 429,
          code: "rate_limited",
          message: RATE_LIMITED_MESSAGE,
          retryAfterSeconds: result.retryAfterSeconds,
        };
  } catch (error) {
    logger().error({ event: "rate_limit.unavailable", bucket: rule.bucket, err: error }, "rate limit failed");
    return { status: 503, code: "unavailable", message: TOOL_MESSAGES.unavailable };
  }
}

/** Why a good token may not be used now, or null. A connection that somebody else made asks no setting but "off". */
function notNow(settings: ToolSettings, { credential, full }: BearerSession): ToolRefusal | null {
  const { connection } = credential;
  if ((!connection || connection.selfMade) && !mayConnectTools(settings, full))
    return { status: 403, ...whyNoTools(settings) };
  return connection?.paused
    ? { status: 403, code: "connection_paused", message: CONNECTION_MESSAGES.paused }
    : null;
}

/**
 * Who is calling, and whether tools are allowed in this Studio for them now. `code` is the one in the address of an
 * MCP call: access is good only at the address it was given for. The REST API has one address for every connection.
 */
export async function guardTool(
  deps: AuthDeps,
  request: Request,
  kind: Via["kind"],
  code: string | null = null,
): Promise<ToolOutcome> {
  enterRequest(acceptRequestId(request.headers.get("x-request-id")));
  const ip = clientIp(request.headers, deps.trustProxy);
  const settings = await readToolSettings(deps.db);
  if (settings.access === "off") return { ok: false, refusal: { status: 403, ...whyNoTools(settings) } };
  const at = clock(deps);
  const token = bearerToken(request);
  const known = token ? await resolveBearer(deps, token, at) : null;
  const here = kind === "api" || (known?.credential.connection?.code ?? null) === code;
  const found = here ? known : null;
  if (!found) {
    // Only failures count here, so nobody can lock out a working tool that shares the address.
    const limited = token && ip ? await limit(deps, LIMITS.failedBearerIp, ip) : null;
    return {
      ok: false,
      refusal: limited ?? { status: 401, code: "signed_out", message: TOOL_MESSAGES.signedOut },
    };
  }
  const { credential, full } = found;
  const via: Via = { kind, name: credential.name };
  setVia(via);
  // Before any refusal that is recorded, so a tool in a loop cannot fill the activity log.
  const limited = await limit(deps, LIMITS.toolCalls, credential.id);
  if (limited) return { ok: false, refusal: limited };
  const refusal = notNow(settings, found);
  if (refusal) {
    await recordRefusal(deps.db, {
      session: full,
      permission: "tools.access",
      refusal: { ok: false, status: 403, code: refusal.code, message: refusal.message },
      what: `${request.method} ${new URL(request.url).pathname}`,
      ip,
    });
    return { ok: false, refusal };
  }
  await noteUse(deps.db, found, at, ip);
  return {
    ok: true,
    caller: { session: narrow(full, credential.scopes, settings), credential, settings, via, ip },
  };
}

export type OperationRule = {
  name: string;
  scope: ActionScope;
  /** The scope for the content it is about, when that has one of its own. */
  data?: DataScope;
  /** Any one of these; null for what every member may do, such as asking who they are. */
  permissions: readonly [Permission, ...Permission[]] | null;
};

/** Whether the caller may run an operation at all. Used for the tool list and before every call. */
export function mayRun(caller: ToolCaller, rule: OperationRule): ToolRefusal | null {
  const { settings, credential, session } = caller;
  if (settings.readOnly && rule.scope !== "read")
    return { status: 403, code: "tools_read_only", message: TOOL_MESSAGES.readOnly };
  if (rule.scope === "publish" && !settings.publishing)
    return { status: 403, code: "publishing_off", message: TOOL_MESSAGES.publishingOff };
  const missing = neededScopes(rule).find((scope) => !credential.scopes.includes(scope));
  if (missing)
    return {
      status: 403,
      code: "insufficient_scope",
      message: TOOL_MESSAGES.scope(missing),
      scope: missing,
    };
  if (!rule.permissions) return null;
  const results = rule.permissions.map((p) => authorize(session, p, { mutation: rule.scope !== "read" }));
  if (results.some((r) => r.ok)) return null;
  return { status: 403, code: "forbidden", message: GUARD_MESSAGES.forbidden };
}

/** `mayRun` for a call that is about to happen: refusals are recorded, and changes have their own limit. */
export async function admitCall(
  deps: AuthDeps,
  caller: ToolCaller,
  rule: OperationRule,
): Promise<ToolRefusal | null> {
  const refusal = mayRun(caller, rule);
  if (refusal) {
    await recordRefusal(deps.db, {
      session: caller.session,
      permission: rule.permissions?.join(" or ") ?? rule.scope,
      refusal: { ok: false, status: 403, code: refusal.code, message: refusal.message },
      what: rule.name,
      ip: caller.ip,
    });
    return refusal;
  }
  return rule.scope === "read" ? null : limit(deps, LIMITS.toolChanges, caller.credential.id);
}
