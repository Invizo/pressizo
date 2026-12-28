import { and, lt, sql } from "drizzle-orm";
import { logger } from "../logging/logger";
import type { Db } from "../db/client";
import { rateLimitCounters } from "../db/schema";

/**
 * Request limits for routes (spec platform-operations: security headers and limits).
 * Fixed windows counted in Postgres, so every web instance shares one count. Sign-in code requests and
 * wrong entries have their own stricter rules in auth/signin.ts; these cover what is left.
 */

export type LimitRule = { bucket: string; limit: number; windowMs: number };

const MINUTE = 60_000;

export const LIMITS = {
  /** Code entries per address are already capped (5 per code, lockout after 10); this caps one network address. */
  verifyCodeIp: { bucket: "verify-code-ip", limit: 30, windowMs: 15 * MINUTE },
  inviteRequestIp: { bucket: "invite-request-ip", limit: 20, windowMs: 60 * MINUTE },
  inviteAcceptIp: { bucket: "invite-accept-ip", limit: 30, windowMs: 15 * MINUTE },
  /** Password entries from one network address. Per address, the lockout after 10 wrong tries applies. */
  passwordIp: { bucket: "password-ip", limit: 30, windowMs: 15 * MINUTE },
  /** New accounts from one network address, and in the whole Studio: the one page that mails addresses strangers type. */
  registerIp: { bucket: "register-ip", limit: 10, windowMs: 60 * MINUTE },
  registerAll: { bucket: "register-all", limit: 60, windowMs: 60 * MINUTE },
  /** One member typing their present password in Settings. */
  passwordEntry: { bucket: "password-entry", limit: 10, windowMs: 15 * MINUTE },
  /** One signed-in member asking for AI suggestions. */
  aiSuggest: { bucket: "ai-suggest", limit: 20, windowMs: MINUTE },
  /** The same for cover pictures, which cost the member far more than a text. */
  aiCover: { bucket: "ai-cover", limit: 10, windowMs: 10 * MINUTE },
  /** Codes for a change of address: per member, per new address and per network address. */
  emailChangeMember: { bucket: "email-change-member", limit: 5, windowMs: 60 * MINUTE },
  emailChangeAddress: { bucket: "email-change-address", limit: 5, windowMs: 60 * MINUTE },
  emailChangeIp: { bucket: "email-change-ip", limit: 20, windowMs: 60 * MINUTE },
  emailChangeEntry: { bucket: "email-change-entry", limit: 10, windowMs: 15 * MINUTE },
  /** State-changing requests by one signed-in member. */
  memberChanges: { bucket: "member-changes", limit: 300, windowMs: MINUTE },
  /** Connected tools: every call of one token or app, and of those the ones that change something. */
  toolCalls: { bucket: "tool-calls", limit: 120, windowMs: MINUTE },
  toolChanges: { bucket: "tool-changes", limit: 30, windowMs: MINUTE },
  /** Calls with a token that does not work, from one network address. */
  failedBearerIp: { bucket: "failed-bearer-ip", limit: 30, windowMs: 15 * MINUTE },
  /** A website's key. The limit here is the highest one; the guard puts the key's own in its place. */
  websiteKey: { bucket: "website-key", limit: 600, windowMs: MINUTE },
  /** The page a client opens to see a post, with its pictures, from one network address; and the answers from there. */
  sharedPostIp: { bucket: "shared-post-ip", limit: 300, windowMs: 5 * MINUTE },
  sharedAnswerIp: { bucket: "shared-answer-ip", limit: 10, windowMs: 15 * MINUTE },
  /** Apps that register themselves, from one network address. */
  registerClientIp: { bucket: "register-client-ip", limit: 20, windowMs: 60 * MINUTE },
} satisfies Record<string, LimitRule>;

export type LimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export async function consume(
  db: Pick<Db, "insert" | "delete">,
  rule: LimitRule,
  key: string,
  now: Date = new Date(),
): Promise<LimitResult> {
  const windowStart = new Date(Math.floor(now.getTime() / rule.windowMs) * rule.windowMs);
  const [row] = await db
    .insert(rateLimitCounters)
    .values({ bucket: rule.bucket, key, windowStart, hits: 1 })
    .onConflictDoUpdate({
      target: [rateLimitCounters.bucket, rateLimitCounters.key, rateLimitCounters.windowStart],
      set: { hits: sql`${rateLimitCounters.hits} + 1` },
    })
    .returning({ hits: rateLimitCounters.hits });
  // The first hit of a window sweeps this bucket's expired windows, so the table does not grow.
  if (row!.hits === 1) {
    await db
      .delete(rateLimitCounters)
      .where(
        and(
          sql`${rateLimitCounters.bucket} = ${rule.bucket}`,
          lt(rateLimitCounters.windowStart, new Date(windowStart.getTime() - rule.windowMs)),
        ),
      );
  }
  if (row!.hits <= rule.limit) return { allowed: true };
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((windowStart.getTime() + rule.windowMs - now.getTime()) / 1000),
  );
  return { allowed: false, retryAfterSeconds };
}

export const RATE_LIMITED_MESSAGE = "Too many requests. Wait a moment and try again.";

export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited", message: RATE_LIMITED_MESSAGE, retryAfterSeconds },
    { status: 429, headers: { "cache-control": "no-store", "retry-after": String(retryAfterSeconds) } },
  );
}

/** Counts one request; returns the 429 to send, or null while under the limit. A null key (no trusted address) is not counted. */
export async function limitOrResponse(
  db: Pick<Db, "insert" | "delete">,
  rule: LimitRule,
  key: string | null,
  now?: Date,
): Promise<Response | null> {
  if (!key) return null;
  try {
    const result = await consume(db, rule, key, now);
    return result.allowed ? null : rateLimitedResponse(result.retryAfterSeconds);
  } catch (error) {
    // A counter that cannot be written must not take the Studio down: the request goes on, and the failure is logged.
    logger().error(
      { event: "rate_limit.unavailable", bucket: rule.bucket, err: error },
      "rate limit store failed",
    );
    return null;
  }
}
