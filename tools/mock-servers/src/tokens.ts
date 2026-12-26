import { randomBytes } from "node:crypto";
import { onReset } from "./state";

export interface TokenRecord {
  service: string;
  token: string;
  kind: "access" | "refresh";
  subject: string;
  expiresAt: number;
  scope?: string;
  meta: Record<string, unknown>;
}

const tokens = new Map<string, TokenRecord>();
const codes = new Map<string, { service: string; data: Record<string, any>; expiresAt: number }>();
onReset(() => {
  tokens.clear();
  codes.clear();
});

export function randomToken(prefix: string, bytes = 24): string {
  return prefix + randomBytes(bytes).toString("base64url");
}

export function issueToken(
  service: string,
  subject: string,
  opts: {
    prefix?: string;
    ttlSeconds?: number | null;
    kind?: "access" | "refresh";
    scope?: string;
    meta?: Record<string, unknown>;
  } = {},
): TokenRecord {
  const rec: TokenRecord = {
    service,
    token: randomToken(opts.prefix ?? `mock_${service}_`),
    kind: opts.kind ?? "access",
    subject,
    expiresAt:
      opts.ttlSeconds === null ? Number.POSITIVE_INFINITY : Date.now() + (opts.ttlSeconds ?? 3600) * 1000,
    scope: opts.scope,
    meta: opts.meta ?? {},
  };
  tokens.set(rec.token, rec);
  return rec;
}

/** Returns the record even when expired, so callers can tell "expired" from "unknown". */
export function lookupToken(
  service: string,
  token: string | undefined,
  kind: "access" | "refresh" = "access",
): TokenRecord | undefined {
  if (!token) return undefined;
  const rec = tokens.get(token);
  return rec && rec.service === service && rec.kind === kind ? rec : undefined;
}

export function isLive(rec: TokenRecord | undefined): rec is TokenRecord {
  return !!rec && rec.expiresAt > Date.now();
}

export function revokeToken(token: string): void {
  tokens.delete(token);
}

/** Makes every access token of a service expire now, so the next call needs a refresh. */
export function expireAccessTokens(service: string): number {
  let n = 0;
  for (const rec of tokens.values()) {
    if (rec.service === service && rec.kind === "access" && rec.expiresAt > Date.now()) {
      rec.expiresAt = Date.now() - 1000;
      n += 1;
    }
  }
  return n;
}

export function issueCode(service: string, data: Record<string, any>): string {
  const code = randomToken(`mock_code_`, 12);
  codes.set(code, { service, data, expiresAt: Date.now() + 10 * 60_000 });
  return code;
}

export function takeCode(service: string, code: string | undefined): Record<string, any> | undefined {
  if (!code) return undefined;
  const rec = codes.get(code);
  codes.delete(code);
  return rec && rec.service === service && rec.expiresAt > Date.now() ? rec.data : undefined;
}
