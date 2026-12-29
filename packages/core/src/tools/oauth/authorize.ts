import { and, eq } from "drizzle-orm";
import { hmac, randomToken } from "../../auth/hash";
import { members, oauthCodes } from "../../db/schema";
import { siteOf } from "../grants";
import { cleanScopes, isToolScope, TOOL_SCOPES, type ToolScope } from "../scopes";
import {
  answerAddress,
  codeOfResource,
  isLoopback,
  matchesDeclared,
  originOf,
  parseReturnAddress,
  resourceOf,
} from "./addresses";
import { at, findClient, type OAuthClient, type OAuthDeps } from "./clients";

/** The first half of the flow: reading a tool's request, and the code a member's "Allow" gives it. */

export const CODE_SECONDS = 60;
export const hashOAuthCode = (secret: string, code: string): string => hmac(secret, "oauth-code", code);

export type ToolRequest = {
  client: OAuthClient;
  redirectUri: string;
  state: string | null;
  scopes: ToolScope[];
  codeChallenge: string;
  resource: string;
};

export type ReadRequest =
  /** The answer cannot go anywhere safe: show the reason and stay in the Studio. */
  | { kind: "page"; code: "unknown_client" | "wrong_return_address" | "unreadable" }
  /** The tool made a mistake, and its return address is not on this computer. */
  | { kind: "page"; code: "unacceptable"; message: string }
  /** The tool made a mistake, and the program that waits on this computer should hear about it. */
  | { kind: "redirect"; to: string }
  | { kind: "ok"; request: ToolRequest };

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const MAX_STATE = 2_000;

const answerTo = (
  appUrl: string,
  redirectUri: string,
  state: string | null,
  answer: Record<string, string>,
) => answerAddress(redirectUri, { ...answer, state, iss: originOf(appUrl) });

/**
 * Reads a tool's request. Call it only for a signed-in member who may connect tools: it can fetch the client's
 * metadata document, and it can send the browser away.
 */
export async function readToolRequest(
  deps: OAuthDeps,
  query: URLSearchParams,
  /** The scopes of the connection the request is for. */
  within: readonly ToolScope[] | null = null,
): Promise<ReadRequest> {
  const single = (name: string): string | null => {
    const values = query.getAll(name);
    return values.length === 1 ? values[0]! : null;
  };
  const clientId = single("client_id");
  if (!clientId) return { kind: "page", code: "unreadable" };
  const client = await findClient(deps, clientId);
  if (!client) return { kind: "page", code: "unknown_client" };
  const redirectUri = single("redirect_uri");
  if (!redirectUri || !matchesDeclared(client.redirectUris, redirectUri))
    return { kind: "page", code: "wrong_return_address" };

  const state = single("state");
  // Anyone can introduce a tool, so an error may not carry a member to a site nobody has allowed (RFC 9700, 4.11.2).
  const refuse = (error: string, description: string): ReadRequest =>
    isLoopback(new URL(redirectUri))
      ? {
          kind: "redirect",
          to: answerTo(deps.appUrl, redirectUri, state && state.length <= MAX_STATE ? state : null, {
            error,
            error_description: description,
          }),
        }
      : { kind: "page", code: "unacceptable", message: description };
  const repeated = [...new Set(query.keys())].find((name) => query.getAll(name).length > 1);
  if (repeated) return refuse("invalid_request", "A parameter was sent more than once.");
  if (state !== null && state.length > MAX_STATE) return refuse("invalid_request", "The state is too long.");
  if (single("response_type") !== "code")
    return refuse("unsupported_response_type", "Only the response type code is supported.");
  const codeChallenge = single("code_challenge");
  if (!codeChallenge || !CHALLENGE.test(codeChallenge) || single("code_challenge_method") !== "S256")
    return refuse("invalid_request", "PKCE with the method S256 is required.");
  const resource = single("resource") ?? resourceOf(deps.appUrl);
  if (codeOfResource(deps.appUrl, resource) === undefined)
    return refuse("invalid_target", `Access is given only for ${resourceOf(deps.appUrl)}.`);
  const scope = single("scope")?.trim() ?? "";
  // Without a wish the member is asked about everything; publishing and docs still have to be chosen.
  const scopes = scope === "" ? [...TOOL_SCOPES] : cleanScopes(scope.split(/ +/));
  if (scopes.length === 0) return refuse("invalid_scope", `The scopes are ${TOOL_SCOPES.join(", ")}.`);
  const offered = within ? scopes.filter((s) => within.includes(s)) : scopes;
  if (offered.length === 0)
    return refuse("invalid_scope", "The connection may do none of what the tool asks for.");
  return {
    kind: "ok",
    request: { client, redirectUri, state, scopes: offered, codeChallenge, resource },
  };
}

/** What the consent page tells the member about the tool. */
export type RequestView = {
  name: string;
  /** The site the tool belongs to. Checked when its metadata document was read from there, else its own claim. */
  site: { host: string; checked: boolean } | null;
  /** Where the answer goes. */
  target:
    { kind: "site"; host: string } | { kind: "computer"; host: string } | { kind: "app"; scheme: string };
  scopes: ToolScope[];
  /** The connection the tool uses, with the names of its apps. Null for the address without a code. */
  connection: { name: string; apps: string[] | null } | null;
};

export function viewOf(
  { client, redirectUri, scopes }: ToolRequest,
  connection: RequestView["connection"] = null,
): RequestView {
  const site = siteOf(client);
  const url = parseReturnAddress(redirectUri)!;
  return {
    name: client.name,
    site: site ? { host: site, checked: client.kind === "metadata" } : null,
    target:
      url.protocol === "https:"
        ? { kind: "site", host: url.host }
        : isLoopback(url)
          ? { kind: "computer", host: url.host }
          : { kind: "app", scheme: url.protocol },
    scopes,
    connection,
  };
}

/** "Do not allow": the tool is told, and nothing is stored. */
export const denyAddress = (deps: Pick<OAuthDeps, "appUrl">, request: ToolRequest): string =>
  answerTo(deps.appUrl, request.redirectUri, request.state, {
    error: "access_denied",
    error_description: "The member did not allow it.",
  });

/**
 * "Allow": a code for the scopes the member left chosen. The caller has checked the session, the role preview and
 * the workspace's settings. Null when nothing the tool asked for was chosen.
 */
export async function allowRequest(
  deps: OAuthDeps,
  memberId: string,
  request: ToolRequest,
  chosen: readonly unknown[],
): Promise<string | null> {
  const scopes = request.scopes.filter((scope) => chosen.filter(isToolScope).includes(scope));
  if (scopes.length === 0) return null;
  const now = at(deps);
  const [active] = await deps.db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.status, "active")));
  if (!active) return null;
  const code = randomToken(32);
  await deps.db.insert(oauthCodes).values({
    codeHash: hashOAuthCode(deps.secret, code),
    clientId: request.client.clientId,
    memberId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    scopes,
    resource: request.resource,
    expiresAt: new Date(now.getTime() + CODE_SECONDS * 1000),
    createdAt: now,
  });
  return answerTo(deps.appUrl, request.redirectUri, request.state, { code });
}
