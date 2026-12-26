import { createHmac } from "node:crypto";
import { safeEqual } from "./hash";

/** The token a page sends in the X-CSRF-Token header. It is derived from the session's secret, never stored. */
export function csrfTokenFor(csrfSecret: string): string {
  return createHmac("sha256", csrfSecret).update("studio-csrf-token").digest("base64url");
}

export function csrfTokenIsValid(csrfSecret: string, presented: string | null | undefined): boolean {
  return !!presented && safeEqual(csrfTokenFor(csrfSecret), presented);
}

/**
 * A state-changing request must come from the Studio's own origin. The Origin header is
 * required; when a client sends none, the Referer must be on the same origin.
 */
export function isSameOrigin(headers: Headers, appUrl: string): boolean {
  const expected = new URL(appUrl).origin;
  const origin = headers.get("origin");
  if (origin) return origin === expected;
  const referer = headers.get("referer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === expected;
  } catch {
    return false;
  }
}

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
