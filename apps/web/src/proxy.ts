import { NextResponse, type NextRequest } from "next/server";
import { acceptRequestId } from "@studio/core/logging/context";
import { maintenance, maintenanceJson, maintenancePage } from "./lib/maintenance";
import { newNonce, secretAddressHeaders, securityHeaders, websiteHeaders } from "./lib/security-headers";

/** Largest request body the Studio accepts anywhere: the biggest upload (200 MB video) plus form overhead. Routes keep their own, smaller limits. */
const MAX_BODY_BYTES = 201 * 1024 * 1024;

const origin = (value: string | undefined): string[] => {
  try {
    return value ? [new URL(value).origin] : [];
  } catch {
    return [];
  }
};

const isProgram = (path: string) => /^\/(api|mcp|oauth\/(token|register|revoke))(\/|$)/.test(path);
const answerOf = (r: Response) => [r.body, { status: r.status, headers: r.headers }] as const;

/** Runs before every page and API request: refuses oversized bodies and adds the security headers and the script nonce. */
export function proxy(request: NextRequest): NextResponse {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "too_large", message: "That request is too large for the Studio." },
      { status: 413, headers: { "cache-control": "no-store" } },
    );
  }
  const trustProxy = ["1", "true", "yes"].includes((process.env.TRUST_PROXY ?? "").trim());
  const headers = securityHeaders({
    nonce: newNonce(),
    development: process.env.NODE_ENV !== "production",
    trustProxy,
    formOrigins: origin(process.env.GITHUB_WEB_URL ?? "https://github.com"),
    storageOrigins: origin(process.env.S3_PUBLIC_ENDPOINT ?? process.env.S3_ENDPOINT),
  });
  // Next reads the nonce from the request's CSP header and puts it on its own scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("content-security-policy", headers["content-security-policy"]!);
  const nonce = /'nonce-([^']+)'/.exec(headers["content-security-policy"]!)![1]!;
  requestHeaders.set("x-nonce", nonce);
  const requestId = acceptRequestId(request.headers.get("x-request-id"));
  requestHeaders.set("x-request-id", requestId);
  const { pathname } = request.nextUrl;
  const importing = pathname.startsWith("/api/health/") ? null : maintenance();
  // A program gets JSON, a browser a page. Both are told to come back.
  const response = !importing
    ? NextResponse.next({ request: { headers: requestHeaders } })
    : new NextResponse(...answerOf(isProgram(pathname) ? maintenanceJson(importing) : maintenancePage()));
  response.headers.set("x-request-id", requestId);
  const sent = pathname.startsWith("/api/content/")
    ? websiteHeaders(headers, pathname)
    : pathname.startsWith("/show/")
      ? secretAddressHeaders(headers)
      : headers;
  for (const [name, value] of Object.entries(sent)) response.headers.set(name, value);
  return response;
}

/**
 * The upload addresses are left out: for a route behind this proxy Next keeps only the first 10 MB of a body, so a
 * longer video would arrive cut off. Raising that limit would let anyone fill the memory, because the body is kept
 * before the route asks who is calling. The routes ask first, have their own size limit and look for an import that runs;
 * next.config.ts sets their headers.
 */
export const config = {
  matcher: [
    {
      source:
        "/((?!_next/static|_next/image|favicon.ico|api/media$|api/v1/media$|api/backup/import/file$).*)",
    },
  ],
};
