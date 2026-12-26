import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const TTL_MS = 15 * 60 * 1000;

/**
 * The `state` sent to GitHub when the install starts and returned to the Setup URL.
 * It binds the return trip to the member who started it, so a link made for someone else is refused.
 */
export function signInstallState(secret: string, memberId: string, now: Date = new Date()): string {
  const expires = now.getTime() + TTL_MS;
  const payload = `${memberId}.${expires}`;
  return `${payload}.${mac(secret, payload)}`;
}

function mac(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(`github-install:${payload}`).digest("base64url");
}

export function verifyInstallState(
  secret: string,
  memberId: string,
  state: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!state) return false;
  const parts = state.split(".");
  if (parts.length !== 3) return false;
  const [member, expires, given] = parts as [string, string, string];
  if (member !== memberId) return false;
  const expected = mac(secret, `${member}.${expires}`);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  return Number(expires) > now.getTime();
}

const same = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

function checkMac(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(`github-check:${payload}`).digest("base64url");
}

/**
 * The `state` for the GitHub sign-in that follows an install. It carries the installation number the Setup URL named
 * (none when the member looks for existing installations), so the number that is checked cannot be swapped on the way.
 */
export function signCheckState(
  secret: string,
  memberId: string,
  installationId: string | null,
  now: Date = new Date(),
): string {
  const nonce = randomBytes(9).toString("base64url");
  const payload = ["check", memberId, installationId ?? "any", nonce, now.getTime() + TTL_MS].join(".");
  return `${payload}.${checkMac(secret, payload)}`;
}

export const isCheckState = (state: string | null | undefined): boolean => !!state?.startsWith("check.");

/** Null when the state is missing, changed, late or another member's. */
export function readCheckState(
  secret: string,
  memberId: string,
  state: string | null | undefined,
  now: Date = new Date(),
): { installationId: string | null } | null {
  const parts = state?.split(".") ?? [];
  if (parts.length !== 6) return null;
  const [kind, member, installation, , expires, given] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  if (kind !== "check" || member !== memberId) return null;
  if (!same(given, checkMac(secret, parts.slice(0, 5).join(".")))) return null;
  if (!(Number(expires) > now.getTime())) return null;
  return { installationId: installation === "any" ? null : installation };
}

/** PKCE (RFC 7636): derived from the state with the server's secret, so nothing has to be stored between the two steps. */
export function pkce(secret: string, state: string): { verifier: string; challenge: string } {
  const verifier = createHmac("sha256", secret).update(`github-pkce:${state}`).digest("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}
