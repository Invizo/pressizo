/**
 * Where to go after signing in. Only a page of this Studio: the value comes from the address bar, so anyone can put
 * anything there. Everything else becomes Home.
 */

const MAX_LENGTH = 8_000;
const INSIDE = "http://studio.invalid";

export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_LENGTH) return "/";
  // A browser reads a backslash as a slash and drops tabs and line breaks, so neither may be here at all.
  if (!value.startsWith("/") || /[\\\p{Cc}]/u.test(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, INSIDE);
  } catch {
    return "/";
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  // "/.//other.example" stays inside while it is read, and leaves as "//other.example" once it is written out.
  if (url.origin !== INSIDE || path.startsWith("//")) return "/";
  // Not a page: the sign-in itself, and addresses that answer programs or start something.
  if (/^\/(sign-in|register|forgot-password|api|mcp|\.well-known)(\/|$)/.test(url.pathname)) return "/";
  return path;
}

/** The sign-in page, with the way back to a page of this Studio. */
export const signInAddress = (returnTo: string): string => {
  const path = safeReturnPath(returnTo);
  return path === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(path)}`;
};
