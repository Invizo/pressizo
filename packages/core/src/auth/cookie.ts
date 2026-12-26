import { ABSOLUTE_SESSION_MS, SESSION_COOKIE } from "./policy";

export { SESSION_COOKIE };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Secure is always set, except when the Studio runs on http://localhost for development
 * (decision 23): browsers refuse to keep Secure cookies from plain http on some platforms.
 */
export function cookieIsSecure(appUrl: string): boolean {
  const url = new URL(appUrl);
  return !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));
}

function attributes(appUrl: string, maxAgeSeconds: number): string {
  return [
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    ...(cookieIsSecure(appUrl) ? ["Secure"] : []),
  ].join("; ");
}

export function buildSessionCookie(token: string, options: { appUrl: string }): string {
  return `${SESSION_COOKIE}=${token}; ${attributes(options.appUrl, ABSOLUTE_SESSION_MS / 1000)}`;
}

export function clearSessionCookie(options: { appUrl: string }): string {
  return `${SESSION_COOKIE}=; ${attributes(options.appUrl, 0)}`;
}

export function readSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=") || null;
  }
  return null;
}
