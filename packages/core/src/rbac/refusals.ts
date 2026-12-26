import { record } from "../activity/record";
import type { Db } from "../db/client";
import type { GuardSession, Refusal } from "./authorize";

export type RefusalContext = {
  session: GuardSession | null;
  permission: string;
  /** A tool can be refused for more reasons than a page (its scope, a workspace setting). */
  refusal: Omit<Refusal, "code"> & { code: string };
  app?: string | null;
  /** "POST /api/posts/abc/publish", or a tool's operation: method and path only, never the query, body, cookie or token. */
  what: string;
  ip?: string | null;
};

/**
 * Writes one `access.refused` entry for a request the guard refused (403 or 404). Signed-out
 * requests (401) have no member to attribute and are not logged. A failure to log never changes the answer.
 */
export async function recordRefusal(db: Pick<Db, "insert">, ctx: RefusalContext): Promise<void> {
  if (!ctx.session || ctx.refusal.status === 401) return;
  try {
    await record(db, {
      action: "access.refused",
      memberId: ctx.session.member.id,
      actorEmail: ctx.session.member.email,
      actorName: ctx.session.member.name,
      targetType: "request",
      targetLabel: ctx.what.slice(0, 200),
      appSlug: ctx.app ?? null,
      ip: ctx.ip ?? null,
      details: { permission: ctx.permission, status: ctx.refusal.status, reason: ctx.refusal.code },
    });
  } catch {
    // The refusal still stands; losing the log line must not turn it into an error.
  }
}
