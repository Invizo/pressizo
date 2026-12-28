/** Response headers for every page and API response (spec platform-operations: security headers and limits). Pure, so a unit test reads them. */

export type HeaderInput = {
  nonce: string;
  development: boolean;
  /** True behind Coolify's TLS proxy. HSTS is sent only then: a plain-HTTP local run must not pin the browser to HTTPS. */
  trustProxy: boolean;
  /**
   * Where uploaded files are served from. Images and videos load from there. Storage on plain http, as on a local
   * machine, switches off the rule that turns every address into https: the browser would ask for files at an address
   * nothing listens on.
   */
  storageOrigins: string[];
  /** Extra places images may load from: the blog address. */
  /** Extra places a form may post to. Only GitHub's web address: creating the App posts the manifest form there. */
  formOrigins?: string[];
};

export function newNonce(): string {
  return btoa(crypto.randomUUID());
}

export function contentSecurityPolicy({
  nonce,
  development,
  storageOrigins,
  formOrigins = [],
}: HeaderInput): string {
  const images = ["'self'", "data:", "blob:", ...storageOrigins].join(" ");
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // Components set style attributes (sizes, bar widths); inline styles cannot run script.
    "style-src 'self' 'unsafe-inline'",
    `img-src ${images}`,
    "font-src 'self'",
    "connect-src 'self'",
    ["media-src 'self' blob:", ...storageOrigins].join(" "),
    "object-src 'none'",
    "base-uri 'self'",
    ["form-action 'self'", ...formOrigins].join(" "),
    "frame-ancestors 'none'",
  ];
  const plainStorage = storageOrigins.some((origin) => origin.startsWith("http:"));
  if (!development && !plainStorage) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function securityHeaders(input: HeaderInput): Record<string, string> {
  const headers: Record<string, string> = {
    "content-security-policy": contentSecurityPolicy(input),
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
  };
  if (input.trustProxy) headers["strict-transport-security"] = "max-age=63072000; includeSubDomains";
  return headers;
}

/**
 * For answers to websites. They are data and pictures, so nothing in them may run or be framed. Only pictures may be
 * shown on another site; no header lets a page of another site read the posts.
 */
export function websiteHeaders(all: Record<string, string>, pathname: string): Record<string, string> {
  const picture = /^\/api\/content\/v1\/[^/]+\/images\//.test(pathname);
  return {
    ...all,
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": picture ? "cross-origin" : "same-origin",
  };
}

/** For a page whose address is the key to it: search engines leave it out, nobody stores it, and no other site learns it. */
export const secretAddressHeaders = (all: Record<string, string>): Record<string, string> => ({
  ...all,
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "cache-control": "no-store",
});
