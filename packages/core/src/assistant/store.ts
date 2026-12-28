import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { assistantChanges, assistantChats, assistantMessages } from "../db/schema";
import {
  ASSISTANT_LIMITS,
  type ChangeAbout,
  type ChangeStatus,
  type ChangeView,
  type ChatEntry,
  type ChatSummary,
  type ChatView,
  type StoredMessage,
  type StoredResult,
} from "./types";

/**
 * The assistant's chats in the database. Every function that takes a chat also takes the member it must belong to, so
 * a chat of somebody else is one that does not exist.
 */

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
export type ChangeRow = typeof assistantChanges.$inferSelect;
export type ChatRow = typeof assistantChats.$inferSelect;

const DAY_MS = 86_400_000;
/** How long a chat stays taken without a sign of life. The turn renews it (`stillBusy`). */
export const BUSY_MS = 60_000;
/** After this a change that never came back is taken as broken off. */
export const RUNNING_MS = 10 * 60_000;

export const UNKNOWN_OUTCOME =
  "Nobody knows whether this was done: the Studio stopped in the middle. Look before you try it again.";

export const titleFrom = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= ASSISTANT_LIMITS.titleChars) return line;
  const cut = line.slice(0, ASSISTANT_LIMITS.titleChars - 3);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).trimEnd()}...`;
};

const own = (memberId: string, chatId: string) =>
  and(eq(assistantChats.id, chatId), eq(assistantChats.memberId, memberId));

export async function findChat(db: Tx, memberId: string, chatId: string): Promise<ChatRow | null> {
  const [row] = await db.select().from(assistantChats).where(own(memberId, chatId));
  return row ?? null;
}

export async function startChat(db: Tx, memberId: string, text: string, now: Date): Promise<ChatRow> {
  const [row] = await db
    .insert(assistantChats)
    .values({
      memberId,
      title: titleFrom(text),
      busyUntil: new Date(now.getTime() + BUSY_MS),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

/** Takes the chat for one answer. False while another window has it. */
export async function claimChat(db: Tx, memberId: string, chatId: string, now: Date): Promise<boolean> {
  const taken = await db
    .update(assistantChats)
    .set({ busyUntil: new Date(now.getTime() + BUSY_MS) })
    .where(
      and(own(memberId, chatId), or(isNull(assistantChats.busyUntil), lt(assistantChats.busyUntil, now))),
    )
    .returning({ id: assistantChats.id });
  return taken.length > 0;
}

export const stillBusy = (db: Tx, chatId: string, now: Date) =>
  db
    .update(assistantChats)
    .set({ busyUntil: new Date(now.getTime() + BUSY_MS) })
    .where(eq(assistantChats.id, chatId));

export const releaseChat = (db: Tx, chatId: string) =>
  db.update(assistantChats).set({ busyUntil: null }).where(eq(assistantChats.id, chatId));

export async function messagesOf(db: Tx, chatId: string): Promise<StoredMessage[]> {
  const rows = await db
    .select({ message: assistantMessages.message })
    .from(assistantMessages)
    .where(eq(assistantMessages.chatId, chatId))
    .orderBy(asc(assistantMessages.seq));
  return rows.map((r) => r.message as StoredMessage);
}

export const changesOf = (db: Tx, chatId: string): Promise<ChangeRow[]> =>
  db
    .select()
    .from(assistantChanges)
    .where(eq(assistantChanges.chatId, chatId))
    .orderBy(asc(assistantChanges.seq), asc(assistantChanges.position));

/** Puts messages at the end of a chat the caller has claimed. Returns the place of the first. */
export async function addMessages(
  db: Tx,
  chatId: string,
  messages: readonly StoredMessage[],
  now: Date,
): Promise<number> {
  const [last] = await db
    .select({ seq: sql<number>`coalesce(max(${assistantMessages.seq}), 0)::int` })
    .from(assistantMessages)
    .where(eq(assistantMessages.chatId, chatId));
  const first = last!.seq + 1;
  await db
    .insert(assistantMessages)
    .values(messages.map((message, i) => ({ chatId, seq: first + i, message, createdAt: now })));
  await db.update(assistantChats).set({ updatedAt: now }).where(eq(assistantChats.id, chatId));
  return first;
}

export type NewChange = {
  callId: string;
  name: string;
  input: unknown;
  about: ChangeAbout;
};

/**
 * An answer that called tools, together with what came of each call. A change is only written down here; the result
 * the model gets for it is made when the member has decided.
 */
export async function addStep(
  db: Db,
  chatId: string,
  answer: Extract<StoredMessage, { role: "assistant" }>,
  results: ({ change: NewChange } | Extract<StoredResult, { text: string }>)[],
  now: Date,
): Promise<ChangeRow[]> {
  return db.transaction(async (tx) => {
    const seq = await addMessages(tx, chatId, [answer], now);
    const changes: ChangeRow[] = [];
    const stored: StoredResult[] = [];
    for (const [position, result] of results.entries()) {
      if (!("change" in result)) {
        stored.push(result);
        continue;
      }
      const { callId, name, input, about } = result.change;
      const [row] = await tx
        .insert(assistantChanges)
        .values({ chatId, seq, position, callId, operation: name, input, about, createdAt: now })
        .returning();
      changes.push(row!);
      stored.push({ id: callId, name, change: row!.id });
    }
    await addMessages(tx, chatId, [{ role: "results", results: stored }], now);
    return changes;
  });
}

/** Takes the waiting changes among these for running. Only one request can win each of them. */
export async function takeChange(db: Tx, chatId: string, id: string, now: Date): Promise<ChangeRow | null> {
  const [row] = await db
    .update(assistantChanges)
    .set({ status: "running", decidedAt: now })
    .where(
      and(
        eq(assistantChanges.id, id),
        eq(assistantChanges.chatId, chatId),
        eq(assistantChanges.status, "waiting"),
      ),
    )
    .returning();
  return row ?? null;
}

export async function finishChange(
  db: Tx,
  id: string,
  end: { status: "done" | "failed"; result: string; message: string; about?: ChangeAbout },
): Promise<void> {
  await db
    .update(assistantChanges)
    .set(end)
    .where(and(eq(assistantChanges.id, id), eq(assistantChanges.status, "running")));
}

/** Says no to waiting changes: to these, or to every one of the chat. `result` is what the model hears. */
export const discardChanges = (db: Tx, chatId: string, result: string, now: Date, ids?: readonly string[]) =>
  db
    .update(assistantChanges)
    .set({ status: "discarded", result, decidedAt: now })
    .where(
      and(
        eq(assistantChanges.chatId, chatId),
        eq(assistantChanges.status, "waiting"),
        ids ? inArray(assistantChanges.id, [...ids]) : undefined,
      ),
    );

/** Ends the changes of a chat that began long ago and never came back. */
export const endBroken = (db: Tx, chatId: string, now: Date) =>
  db
    .update(assistantChanges)
    .set({ status: "failed", result: UNKNOWN_OUTCOME, message: UNKNOWN_OUTCOME })
    .where(
      and(
        eq(assistantChanges.chatId, chatId),
        eq(assistantChanges.status, "running"),
        lt(assistantChanges.decidedAt, new Date(now.getTime() - RUNNING_MS)),
      ),
    );

export const changeView = (row: ChangeRow): ChangeView => ({
  ...(row.about as ChangeAbout),
  id: row.id,
  status: row.status as ChangeStatus,
  message: row.message,
});

/** What comes next in a chat, from its last message and its changes. */
export function nextOf(messages: readonly StoredMessage[], changes: readonly ChangeRow[]): ChatView["next"] {
  if (changes.some((c) => c.status === "waiting" || c.status === "running")) return "decide";
  const last = messages.at(-1);
  if (!last || (last.role === "assistant" && !last.stopped)) return "write";
  return "go_on";
}

/** A chat as the panel shows it. `titleOf` gives the words for an operation. */
export function viewOf(
  chat: ChatRow,
  messages: readonly StoredMessage[],
  changes: readonly ChangeRow[],
  titleOf: (operation: string) => string,
  now: Date,
): ChatView {
  const byId = new Map(changes.map((c) => [c.id, c]));
  const entries: ChatEntry[] = [];
  for (const message of messages) {
    if (message.role === "user")
      entries.push({
        kind: "user",
        text: message.text,
        ...(message.files
          ? { files: message.files.map((f) => (f.kind === "text" ? { kind: f.kind, name: f.name } : f)) }
          : {}),
      });
    else if (message.role === "assistant") {
      if (message.text || message.stopped)
        entries.push({ kind: "assistant", text: message.text, stopped: message.stopped === true });
    } else {
      const steps = message.results.flatMap((r) => ("change" in r || r.failed ? [] : [titleOf(r.name)]));
      const asked = message.results.flatMap((r) => ("change" in r ? (byId.get(r.change) ?? []) : []));
      if (steps.length > 0) entries.push({ kind: "steps", steps });
      if (asked.length > 0) entries.push({ kind: "changes", changes: asked.map(changeView) });
    }
  }
  return {
    id: chat.id,
    title: chat.title,
    busy: chat.busyUntil !== null && chat.busyUntil > now,
    entries,
    next: nextOf(messages, changes),
  };
}

// The list of earlier chats

const MAX_LISTED = 100;
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The member's chats, the last one first. `search` looks at the titles and at what the member wrote. */
export async function listChats(
  db: Tx,
  memberId: string,
  now: Date,
  search?: string,
): Promise<ChatSummary[]> {
  const like = search?.trim() ? `%${escapeLike(search.trim())}%` : null;
  const rows = await db
    .select({ id: assistantChats.id, title: assistantChats.title, updatedAt: assistantChats.updatedAt })
    .from(assistantChats)
    .where(
      and(
        eq(assistantChats.memberId, memberId),
        sql`${assistantChats.updatedAt} >= ${oldest(now).toISOString()}`,
        like
          ? or(
              sql`${assistantChats.title} ilike ${like}`,
              sql`exists (select 1 from ${assistantMessages} where ${assistantMessages.chatId} = ${assistantChats.id}
                and ${assistantMessages.message}->>'role' = 'user' and ${assistantMessages.message}->>'text' ilike ${like})`,
            )
          : undefined,
      ),
    )
    .orderBy(desc(assistantChats.updatedAt))
    .limit(MAX_LISTED);
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

export async function renameChat(db: Tx, memberId: string, chatId: string, title: string): Promise<boolean> {
  const rows = await db
    .update(assistantChats)
    .set({ title: titleFrom(title) })
    .where(own(memberId, chatId))
    .returning({ id: assistantChats.id });
  return rows.length > 0;
}

export async function deleteChat(db: Tx, memberId: string, chatId: string): Promise<boolean> {
  const rows = await db
    .delete(assistantChats)
    .where(own(memberId, chatId))
    .returning({ id: assistantChats.id });
  return rows.length > 0;
}

const oldest = (now: Date) => new Date(now.getTime() - ASSISTANT_LIMITS.keepDays * DAY_MS);

/** Removes chats three months after their last message. Runs every hour in the worker. */
export async function cleanUpChats(db: Tx, now: Date): Promise<number> {
  const rows = await db
    .delete(assistantChats)
    .where(lt(assistantChats.updatedAt, oldest(now)))
    .returning({ id: assistantChats.id });
  return rows.length;
}
