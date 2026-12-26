import { BlockList, isIP } from "node:net";
import { CODE } from "../code";
import { TOOL_SCOPES } from "../scopes";

/** The addresses of the Studio's sign-in for tools, and the rules for addresses that tools bring with them. */

export const originOf = (appUrl: string): string => new URL(appUrl).origin;
/** What access is given for: /mcp, or the address of one connection. A token asked for anything else is refused. */
export const resourceOf = (appUrl: string, code: string | null = null): string =>
  new URL(code === null ? "/mcp" : `/mcp/${code}`, appUrl).href;

/** The connection code in a resource, null for /mcp itself, undefined when it is no address of this Studio's tools. */
export function codeOfResource(appUrl: string, resource: string): string | null | undefined {
  if (resource === resourceOf(appUrl)) return null;
  const code = resource.slice(resource.lastIndexOf("/") + 1);
  return CODE.test(code) && resource === resourceOf(appUrl, code) ? code : undefined;
}

/** Where a client finds the sign-in that belongs to a resource (RFC 9728): the path of the resource comes last. */
export const resourceMetadataUrl = (appUrl: string, code: string | null = null): string =>
  new URL(`/.well-known/oauth-protected-resource${new URL(resourceOf(appUrl, code)).pathname}`, appUrl).href;

/** RFC 9728. Nothing is looked up for a code, so the answer does not say which codes exist. */
export function protectedResourceMetadata(appUrl: string, code: string | null = null) {
  return {
    resource: resourceOf(appUrl, code),
    resource_name: "Pressizo",
    authorization_servers: [originOf(appUrl)],
    scopes_supported: [...TOOL_SCOPES],
    bearer_methods_supported: ["header"],
  };
}

/** RFC 8414: how the sign-in works. One flow, public clients, PKCE with S256. */
export function authorizationServerMetadata(appUrl: string) {
  const origin = originOf(appUrl);
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    scopes_supported: [...TOOL_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
}

// Return addresses

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Schemes a browser or the system treats as content, code or a system tool, never as "the app that asked". */
const FORBIDDEN_SCHEMES =
  /^(javascript|data|vbscript|file|blob|filesystem|about|view-source|ws|wss|ftp|mailto|tel|sms|intent|content|jar|resource|chrome|chrome-extension|moz-extension|edge|search|search-ms|ms-.*|shell|ssh|telnet):$/;
const MAX_ADDRESS = 2000;

export const isLoopback = (url: URL): boolean => url.protocol === "http:" && LOOPBACK.has(url.hostname);

/** A return address a tool may declare: https, http on this computer, or the tool's own scheme. Null otherwise. */
export function parseReturnAddress(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > MAX_ADDRESS) return null;
  // The URL parser drops these characters silently, so the address checked would not be the one used.
  if (/[\s\\#\p{Cc}]/u.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:" || isLoopback(url)) return url;
  if (url.protocol === "http:" || FORBIDDEN_SCHEMES.test(url.protocol)) return null;
  return url;
}

/**
 * The address must be one the tool declared, character for character. Only the port of an address on this computer may
 * differ, because a program takes whichever port is free (RFC 8252, 7.3).
 */
export function matchesDeclared(declared: readonly string[], given: string): boolean {
  if (declared.includes(given)) return parseReturnAddress(given) !== null;
  const url = parseReturnAddress(given);
  if (!url || !isLoopback(url)) return false;
  return declared.some((entry) => {
    const other = parseReturnAddress(entry);
    return (
      other !== null &&
      isLoopback(other) &&
      other.hostname === url.hostname &&
      other.pathname === url.pathname &&
      other.search === url.search
    );
  });
}

/** Adds the answer to a return address, next to whatever its query already holds. */
export function answerAddress(returnAddress: string, answer: Record<string, string | null>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(answer)) if (value !== null) query.set(name, value);
  return `${returnAddress}${returnAddress.includes("?") ? "&" : "?"}${query}`;
}

// Public network addresses

const NOT_PUBLIC_V4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  NOT_PUBLIC_V4.addSubnet(net, bits, "ipv4");

/** Only 2000::/3 is given out for the public internet; parts of it carry IPv4 addresses or are for documentation. */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
const NOT_PUBLIC_V6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  NOT_PUBLIC_V6.addSubnet(net, bits, "ipv6");

/** Whether an IP address belongs to the public internet. Anything unclear is not. */
export function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !NOT_PUBLIC_V4.check(address, "ipv4");
  if (family === 6) return GLOBAL_V6.check(address, "ipv6") && !NOT_PUBLIC_V6.check(address, "ipv6");
  return false;
}
