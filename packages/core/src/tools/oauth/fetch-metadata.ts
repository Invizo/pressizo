import { lookup as dnsLookup } from "node:dns/promises";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import { isPublicIp } from "./addresses";

/**
 * Reads a client metadata document. A stranger chooses this address, so the Studio calls only public https addresses:
 * the name is resolved once, every address it gives must be public, and the connection goes to exactly those. No
 * redirects, five seconds, 64 KB.
 */

export const METADATA_TIMEOUT_MS = 5_000;
export const METADATA_MAX_BYTES = 64 * 1024;

export type Resolve = (hostname: string) => Promise<{ address: string; family: number }[]>;
export type Transport = (
  url: URL,
  addresses: { address: string; family: number }[],
  signal: AbortSignal,
) => Promise<{ status: number; contentType: string; body: string }>;

export type FetchDeps = { resolve?: Resolve; transport?: Transport };

export class MetadataError extends Error {}

/** The shape a client's address must have before anything is looked up. */
export function parseClientAddress(value: string): URL | null {
  if (value.length > 500 || /[\s\\#\p{Cc}]/u.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // `href` equal to the given text rules out dot segments, a written default port and odd spellings of the host.
  if (url.protocol !== "https:" || url.href !== value || url.username || url.password) return null;
  if (url.port !== "" || url.pathname === "/" || isIP(url.hostname.replace(/^\[|\]$/g, ""))) return null;
  return url.hostname.includes(".") && !url.hostname.endsWith(".") ? url : null;
}

const resolveName: Resolve = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

const readOverHttps: Transport = (url, addresses, signal) =>
  new Promise((resolve, reject) => {
    // Node asks this for the address to connect to: it gets the checked ones, never a second answer from DNS.
    const lookup: LookupFunction = (_host, options, callback) => {
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0]!.address, addresses[0]!.family);
    };
    const request = https.request(
      url,
      { method: "GET", agent: false, lookup, signal, headers: { accept: "application/json" } },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > METADATA_MAX_BYTES) {
            request.destroy(new MetadataError("too large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            contentType: response.headers["content-type"] ?? "",
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });

/** The document as an object, or a MetadataError that says in general terms why there is none. */
export async function fetchClientDocument(
  url: URL,
  { resolve = resolveName, transport = readOverHttps }: FetchDeps = {},
): Promise<Record<string, unknown>> {
  const signal = AbortSignal.timeout(METADATA_TIMEOUT_MS);
  const timedOut = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(new MetadataError("took too long")), { once: true });
  });
  // The race may be over before the timer; its rejection then has nobody waiting for it.
  timedOut.catch(() => {});
  const read = async () => {
    const addresses = await resolve(url.hostname);
    if (addresses.length === 0 || !addresses.every((a) => isPublicIp(a.address)))
      throw new MetadataError("not a public address");
    const answer = await transport(url, addresses, signal);
    if (answer.status !== 200) throw new MetadataError(`answered with ${answer.status}`);
    if (!/^application\/([a-z0-9.+-]+\+)?json\b/i.test(answer.contentType))
      throw new MetadataError("not JSON");
    if (Buffer.byteLength(answer.body) > METADATA_MAX_BYTES) throw new MetadataError("too large");
    const value: unknown = JSON.parse(answer.body);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new MetadataError("not an object");
    return value as Record<string, unknown>;
  };
  try {
    return await Promise.race([read(), timedOut]);
  } catch (error) {
    if (error instanceof MetadataError) throw error;
    throw new MetadataError(error instanceof SyntaxError ? "not JSON" : "could not be reached");
  }
}
