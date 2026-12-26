import { clock, type AuthDeps } from "../../auth/deps";
import { clientIp, jsonResponse } from "../../auth/http";
import { acceptRequestId, enterRequest } from "../../logging/context";
import { LIMITS, limitOrResponse } from "../../rate-limit/limiter";
import { readToolSettings, TOOL_ACCESS_MESSAGES } from "../access";
import { registerClient, type OAuthDeps } from "./clients";
import { exchangeCode, giveBack, renewAccess, type OAuthFailure } from "./exchange";
import { readText } from "../../net/body";

/** Request handlers for the sign-in for tools. The files under apps/web/src/app are thin wrappers. */

export type OAuthHttpDeps = AuthDeps & Pick<OAuthDeps, "fetching">;

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };
export const MAX_FORM = 16_000;
const MAX_REGISTRATION = 32_000;

const oauthError = (status: number, error: string, message: string): Response =>
  jsonResponse(status, { error, error_description: message }, NO_STORE);
const failureResponse = (failure: OAuthFailure): Response =>
  oauthError(failure.status, failure.error, failure.message);

/** At most `max` characters of the body; null when it is longer or cannot be read. */
export async function textOf(request: Request, max: number): Promise<string | null> {
  return readText(request, max).catch(() => null);
}

/** The form a tool sends, or null. A field that comes twice makes the whole form unusable. */
async function formOf(request: Request): Promise<Map<string, string> | null> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get("content-type") ?? "")) return null;
  const text = await textOf(request, MAX_FORM);
  if (text === null) return null;
  const fields = new Map<string, string>();
  for (const [name, value] of new URLSearchParams(text)) {
    if (fields.has(name)) return null;
    fields.set(name, value);
  }
  return fields;
}

/** Starts the request for the log and says where it came from. */
export const begin = (deps: AuthDeps, request: Request): string | null => {
  enterRequest(acceptRequestId(request.headers.get("x-request-id")));
  return clientIp(request.headers, deps.trustProxy);
};

const BAD_FORM = "Send the fields as application/x-www-form-urlencoded, each one once.";

/** POST /oauth/token. Public: the code with its verifier, or the renewal token, is the credential. */
export async function handleToken(deps: OAuthHttpDeps, request: Request): Promise<Response> {
  const ip = begin(deps, request);
  const form = await formOf(request);
  if (!form) return oauthError(400, "invalid_request", BAD_FORM);
  const field = (name: string) => form.get(name) ?? "";
  const type = field("grant_type");
  if (type !== "authorization_code" && type !== "refresh_token")
    return oauthError(400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  const clientId = field("client_id");
  const resource = form.get("resource") ?? null;
  const missing = (type === "refresh_token" ? ["client_id", "refresh_token"] : FOR_A_CODE).filter(
    (name) => !field(name),
  );
  if (missing.length > 0) return oauthError(400, "invalid_request", `Missing: ${missing.join(", ")}.`);
  const result =
    type === "refresh_token"
      ? await renewAccess(deps, {
          token: field("refresh_token"),
          clientId,
          scope: form.get("scope") ?? null,
          resource,
          ip,
        })
      : await exchangeCode(deps, {
          code: field("code"),
          clientId,
          redirectUri: field("redirect_uri"),
          verifier: field("code_verifier"),
          resource,
          ip,
        });
  if (result.ok) return jsonResponse(200, result.answer, NO_STORE);
  // Guessing codes or tokens counts as a failed call, like a wrong bearer token.
  const limited =
    result.error === "invalid_grant"
      ? await limitOrResponse(deps.db, LIMITS.failedBearerIp, ip, clock(deps))
      : null;
  return limited ?? failureResponse(result);
}
const FOR_A_CODE = ["client_id", "code", "redirect_uri", "code_verifier"];

/** POST /oauth/register. Public, because a tool introduces itself before anyone is signed in; off while tools are off. */
export async function handleRegister(deps: OAuthHttpDeps, request: Request): Promise<Response> {
  const ip = begin(deps, request);
  if ((await readToolSettings(deps.db)).access === "off")
    return oauthError(403, "access_denied", TOOL_ACCESS_MESSAGES.off);
  // Behind no proxy there is no address to count by, so all registrations then share one count.
  const limited = await limitOrResponse(deps.db, LIMITS.registerClientIp, ip ?? "unknown", clock(deps));
  if (limited) return limited;
  let value: unknown = null;
  try {
    value = JSON.parse((await textOf(request, MAX_REGISTRATION)) ?? "");
  } catch {
    // Answered below.
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return oauthError(400, "invalid_client_metadata", "Send the client's description as a JSON object.");
  const result = await registerClient(deps, value as Record<string, unknown>);
  return result.ok ? jsonResponse(201, result.body, NO_STORE) : oauthError(400, result.error, result.message);
}

/** POST /oauth/revoke. Public: holding the token is what allows giving it back. Says the same for an unknown one. */
export async function handleRevoke(deps: OAuthHttpDeps, request: Request): Promise<Response> {
  const ip = begin(deps, request);
  const form = await formOf(request);
  const token = form?.get("token");
  if (!form || !token) return oauthError(400, "invalid_request", form ? "Missing: token." : BAD_FORM);
  await giveBack(deps, { token, clientId: form.get("client_id") ?? null, ip });
  return new Response(null, { status: 200, headers: NO_STORE });
}
