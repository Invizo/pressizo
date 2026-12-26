import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** GitHub allows one hour between pressing the button and finishing on GitHub, so the state lives as long. */
export const CREATE_STATE_TTL_MS = 60 * 60 * 1000;

function mac(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(`github-create:${payload}`).digest("base64url");
}

/**
 * The `state` sent with the App manifest and returned with the code.
 * It binds the return trip to the member who pressed the button and carries its own expiry.
 */
export function signCreateState(secret: string, memberId: string, now: Date = new Date()): string {
  const payload = `${memberId}.${randomBytes(9).toString("base64url")}.${now.getTime() + CREATE_STATE_TTL_MS}`;
  return `${payload}.${mac(secret, payload)}`;
}

export function verifyCreateState(
  secret: string,
  memberId: string,
  state: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!state) return false;
  const parts = state.split(".");
  if (parts.length !== 4) return false;
  const [member, nonce, expires, given] = parts as [string, string, string, string];
  if (member !== memberId) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(mac(secret, `${member}.${nonce}.${expires}`));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  return Number(expires) > now.getTime();
}
