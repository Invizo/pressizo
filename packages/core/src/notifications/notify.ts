import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { notifications } from "../db/schema";

/** One in-app notice for one member. `kind` is a stable code for the sender (for example `post.sent_back`). */
export type NewNotice = { memberId: string; kind: string; message: string; link?: string | null };
export type Notice = {
  id: string;
  kind: string;
  message: string;
  link: string | null;
  read: boolean;
  createdAt: Date;
};

const MESSAGE_MAX = 500;

/** Adds a notice to the member's list in the Studio. Later groups (social approvals, failed posts) use the same call. */
export async function notify(db: Pick<Db, "insert">, notice: NewNotice): Promise<void> {
  await db.insert(notifications).values({
    memberId: notice.memberId,
    kind: notice.kind,
    message: notice.message.slice(0, MESSAGE_MAX),
    link: notice.link ?? null,
  });
}

/**
 * Adds a notice that takes the place of the member's unread one of the same kind and link, for news that grows (a post
 * that reaches its accounts one after the other). A notice that was read stays. Call it in a transaction.
 */
export async function notifyLatest(
  db: Pick<Db, "insert" | "delete">,
  notice: NewNotice & { link: string },
): Promise<void> {
  await db
    .delete(notifications)
    .where(
      and(
        eq(notifications.memberId, notice.memberId),
        eq(notifications.kind, notice.kind),
        eq(notifications.link, notice.link),
        isNull(notifications.readAt),
      ),
    );
  await notify(db, notice);
}

export async function listNotices(db: Db, memberId: string, limit = 20): Promise<Notice[]> {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.memberId, memberId))
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    message: r.message,
    link: r.link,
    read: r.readAt !== null,
    createdAt: r.createdAt,
  }));
}

export async function unreadCount(db: Db, memberId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.memberId, memberId), isNull(notifications.readAt)));
  return row?.n ?? 0;
}

/** Marks one notice (or, with no id, all of the member's notices) as read. Only the member's own notices change. */
export async function markRead(db: Db, memberId: string, id?: string, now = new Date()): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: now })
    .where(
      and(
        eq(notifications.memberId, memberId),
        isNull(notifications.readAt),
        ...(id ? [eq(notifications.id, id)] : []),
      ),
    );
}
