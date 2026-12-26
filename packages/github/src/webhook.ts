import { createHmac, timingSafeEqual } from "node:crypto";

/** GitHub signs the raw body with the webhook secret: `X-Hub-Signature-256: sha256=<hex>`. */
export function signWebhookBody(secret: string, rawBody: string | Buffer): string {
  return "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
}

/** True only for a well formed header that matches the HMAC of the exact bytes received. Constant time compare. */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string | Buffer,
  header: string | null | undefined,
): boolean {
  if (!secret || !header || !/^sha256=[0-9a-f]{64}$/.test(header)) return false;
  const expected = Buffer.from(signWebhookBody(secret, rawBody));
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
