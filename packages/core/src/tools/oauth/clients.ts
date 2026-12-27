import { eq } from "drizzle-orm";
import { randomToken } from "../../auth/hash";
import { oauthClients } from "../../db/schema";
import { logger } from "../../logging/logger";
import type { TokenDeps } from "../tokens";
import { parseReturnAddress } from "./addresses";
import { fetchClientDocument, MetadataError, parseClientAddress, type FetchDeps } from "./fetch-metadata";

/** Tools that introduced themselves: by a metadata document at their own address, or by registering here. */

export type OAuthClient = typeof oauthClients.$inferSelect;
export type OAuthDeps = TokenDeps & {
  appUrl: string;
  /** Tests replace the name lookup and the connection. */
  fetching?: FetchDeps;
};

/** A document is read again after this long. The specification of this change allows a day at most. */
const REFRESH_MS = 60 * 60_000;
const MAX_RETURN_ADDRESSES = 20;
const MAX_NAME = 80;
const REGISTERED_ID = /^ivz_client_[A-Za-z0-9_-]{22}$/;

export const at = (deps: TokenDeps): Date => (deps.now ? deps.now() : new Date());

/** The name is the tool's own claim: no control or direction characters, so it cannot reshape the page or the log. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...name].slice(0, MAX_NAME).join("").trim() || null;
}

function websiteOf(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

type Described = { name: string | null; website: string | null; redirectUris: string[] };

/** The parts of a client's description that both ways share, or why it cannot be used. */
function describe(
  value: Record<string, unknown>,
): Described | { problem: "redirect" | "metadata"; why: string } {
  const uris = value.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_RETURN_ADDRESSES)
    return { problem: "redirect", why: `redirect_uris must hold 1 to ${MAX_RETURN_ADDRESSES} addresses.` };
  if (!uris.every((uri): uri is string => parseReturnAddress(uri) !== null))
    return {
      problem: "redirect",
      why: "Each of redirect_uris must be an https address, an http address on localhost, or the app's own scheme, without a fragment.",
    };
  const grants = value.grant_types;
  if (grants !== undefined && !(Array.isArray(grants) && grants.includes("authorization_code")))
    return { problem: "metadata", why: "Only the authorization_code flow is supported." };
  const responses = value.response_types;
  if (responses !== undefined && !(Array.isArray(responses) && responses.includes("code")))
    return { problem: "metadata", why: "Only the response type code is supported." };
  return {
    name: cleanName(value.client_name),
    website: websiteOf(value.client_uri),
    redirectUris: [...new Set(uris)],
  };
}

/**
 * The Studio knows clients by their address and PKCE only, and says so in its metadata. A document may prefer another way
 * to sign in, as ChatGPT's does with a signed key, as long as it lists "none" among those it can use.
 */
function worksWithoutSecret(document: Record<string, unknown>): boolean {
  const method = document.token_endpoint_auth_method;
  const others = document.token_endpoint_auth_methods_supported;
  return method === undefined || method === "none" || (Array.isArray(others) && others.includes("none"));
}

/**
 * The client behind an ID, or null when there is none that can be used. A metadata address is fetched, so call this
 * only for a signed-in member who may connect tools.
 */
export async function findClient(deps: OAuthDeps, clientId: string): Promise<OAuthClient | null> {
  const [known] = await deps.db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId));
  if (REGISTERED_ID.test(clientId)) return known ?? null;
  const url = parseClientAddress(clientId);
  if (!url) return null;
  const now = at(deps);
  if (known?.refreshAfter && known.refreshAfter > now) return known;
  try {
    const document = await fetchClientDocument(url, deps.fetching);
    if (document.client_id !== clientId) throw new MetadataError("names another client_id");
    if (!worksWithoutSecret(document)) throw new MetadataError("is not a public client");
    const described = describe(document);
    if ("problem" in described) throw new MetadataError(described.why);
    const values = {
      kind: "metadata",
      name: described.name ?? url.hostname,
      website: described.website,
      redirectUris: described.redirectUris,
      refreshAfter: new Date(now.getTime() + REFRESH_MS),
    };
    const [row] = await deps.db
      .insert(oauthClients)
      .values({ clientId, ...values, createdAt: now })
      .onConflictDoUpdate({ target: oauthClients.clientId, set: values })
      .returning();
    return row!;
  } catch (error) {
    if (!(error instanceof MetadataError)) throw error;
    logger().warn(
      { event: "oauth.client_document_refused", host: url.hostname, reason: error.message },
      "client metadata document refused",
    );
    return null;
  }
}

export type RegisterResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: "invalid_redirect_uri" | "invalid_client_metadata"; message: string };

/** RFC 7591 for public clients. Whatever the tool asked for, it gets no secret and authenticates with PKCE only. */
export async function registerClient(
  deps: OAuthDeps,
  value: Record<string, unknown>,
): Promise<RegisterResult> {
  const described = describe(value);
  if ("problem" in described)
    return {
      ok: false,
      error: described.problem === "redirect" ? "invalid_redirect_uri" : "invalid_client_metadata",
      message: described.why,
    };
  const now = at(deps);
  const clientId = `ivz_client_${randomToken(16)}`;
  const name = described.name ?? "Unnamed app";
  await deps.db.insert(oauthClients).values({
    clientId,
    kind: "registered",
    name,
    website: described.website,
    redirectUris: described.redirectUris,
    createdAt: now,
  });
  return {
    ok: true,
    body: {
      client_id: clientId,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      client_name: name,
      ...(described.website ? { client_uri: described.website } : {}),
      redirect_uris: described.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  };
}
