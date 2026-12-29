import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { docComments, docs, members } from "../db/schema";
import { notifyLatest } from "../notifications/notify";
import type { GuardSession } from "../rbac/authorize";
import { readableDocs } from "./access";
import { isDocId, readableDoc, type SaveOptions } from "./docs";
import { DOC_MESSAGES, docNotFound, fail, type DocFailure } from "./messages";
import { mentionTargets } from "./people";
import { isBlockId, unitsOf, type DocJson } from "./schema";

const TEXT_MAX = 4_000;
const QUOTE_MAX = 200;

export type DocComment = {
  id: string;
  parentId: string | null;
  blockId: string | null;
  /** The words of the block when the comment was written. */
  quote: string;
  text: string;
  by: string | null;
  mine: boolean;
  settled: boolean;
  settledBy: string | null;
  createdAt: Date;
};

export async function listComments(
  db: Db,
  session: GuardSession,
  docId: string,
): Promise<DocComment[] | null> {
  if (!(await readableDoc(db, session, docId))) return null;
  const settler = sql<
    string | null
  >`(select coalesce(nullif(m.name, ''), m.email) from members m where m.id = ${docComments.settledBy})`;
  const rows = await db
    .select({
      id: docComments.id,
      parentId: docComments.parentId,
      blockId: docComments.blockId,
      quote: docComments.quote,
      text: docComments.text,
      memberId: docComments.memberId,
      by: sql<string | null>`coalesce(nullif(${members.name}, ''), ${members.email})`,
      settledAt: docComments.settledAt,
      settledBy: settler,
      createdAt: docComments.createdAt,
    })
    .from(docComments)
    .leftJoin(members, eq(members.id, docComments.memberId))
    .where(eq(docComments.docId, docId))
    .orderBy(asc(docComments.createdAt), asc(docComments.id));
  return rows.map(({ memberId, settledAt, ...row }) => ({
    ...row,
    mine: memberId === session.member.id,
    settled: settledAt !== null,
  }));
}

export type NewComment = { text: string; blockId?: string | null; parentId?: string | null };

/** A comment on a block, on the whole doc, or an answer. Also on a locked doc: it does not change the text. */
export async function addComment(
  db: Db,
  session: GuardSession,
  docId: string,
  input: NewComment,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | DocFailure> {
  const row = await readableDoc(db, session, docId);
  if (!row) return docNotFound();
  const text = input.text.trim();
  if (!text) return fail(400, "text_needed", DOC_MESSAGES.commentNeeded);
  if (text.length > TEXT_MAX) return fail(400, "too_long", DOC_MESSAGES.commentLong);
  const parent = input.parentId ? await firstOf(db, docId, input.parentId) : null;
  if (input.parentId && !parent) return fail(404, "comment_gone", DOC_MESSAGES.commentGone);
  const blockId = parent ? parent.blockId : isBlockId(input.blockId) ? input.blockId : null;
  const block = blockId ? unitsOf(row.body as DocJson).find((u) => u.id === blockId) : null;
  return db.transaction(async (tx) => {
    const [made] = await tx
      .insert(docComments)
      .values({
        docId,
        parentId: parent?.id ?? null,
        blockId,
        quote: parent ? "" : (block?.words ?? "").slice(0, QUOTE_MAX),
        text,
        memberId: session.member.id,
        createdAt: options.now ?? new Date(),
      })
      .returning({ id: docComments.id });
    // An answer opens a settled comment again, or nobody would see it.
    if (parent?.settledAt)
      await tx
        .update(docComments)
        .set({ settledAt: null, settledBy: null })
        .where(eq(docComments.id, parent.id));
    if (row.privateTo === null) {
      const thread = parent
        ? await tx
            .select({ memberId: docComments.memberId })
            .from(docComments)
            .where(sql`${docComments.id} = ${parent.id} or ${docComments.parentId} = ${parent.id}`)
        : [];
      const concerned = [row.createdBy, ...thread.map((t) => t.memberId)].filter(
        (m): m is string => m !== null && m !== session.member.id,
      );
      for (const memberId of await mentionTargets(tx, concerned))
        await notifyLatest(tx, {
          memberId,
          kind: "doc.comment",
          message: `${session.member.name || session.member.email} ${parent ? "answered a comment" : "commented"} in "${row.title || "Untitled"}".`,
          link: `/docs/${docId}?comments=open`,
        });
    }
    return { ok: true as const, id: made!.id };
  });
}

/** The comment a thread starts with. Answers cannot be answered on their own. */
async function firstOf(db: Db, docId: string, id: string) {
  if (!isDocId(id)) return null;
  const [row] = await db
    .select()
    .from(docComments)
    .where(and(eq(docComments.id, id), eq(docComments.docId, docId), isNull(docComments.parentId)));
  return row ?? null;
}

/** Settles a comment with its answers, or opens it again. It stays readable either way. */
export async function settleComment(
  db: Db,
  session: GuardSession,
  docId: string,
  id: string,
  settled: boolean,
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  if (!(await readableDoc(db, session, docId))) return docNotFound();
  const row = await firstOf(db, docId, id);
  if (!row) return fail(404, "comment_gone", DOC_MESSAGES.commentGone);
  if ((row.settledAt !== null) !== settled)
    await db
      .update(docComments)
      .set({
        settledAt: settled ? (options.now ?? new Date()) : null,
        settledBy: settled ? session.member.id : null,
      })
      .where(eq(docComments.id, id));
  return { ok: true };
}

/** Takes back one's own comment. With the first of a thread its answers go too, so that is refused once there are any. */
export async function deleteComment(
  db: Db,
  session: GuardSession,
  docId: string,
  id: string,
): Promise<{ ok: true } | DocFailure> {
  if (!(await readableDoc(db, session, docId)) || !isDocId(id)) return docNotFound();
  const gone = await db
    .delete(docComments)
    .where(
      and(
        eq(docComments.id, id),
        eq(docComments.docId, docId),
        eq(docComments.memberId, session.member.id),
        sql`not exists (select 1 from doc_comments a where a.parent_id = ${docComments}.id)`,
      ),
    )
    .returning({ id: docComments.id });
  return gone.length > 0 ? { ok: true } : fail(409, "comment_kept", DOC_MESSAGES.commentKept);
}

/** How many comments wait to be settled, for the button that opens them. */
export async function openCommentCount(db: Db, session: GuardSession, docId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(docComments)
    .innerJoin(docs, eq(docs.id, docComments.docId))
    .where(
      and(
        eq(docComments.docId, docId),
        readableDocs(session),
        isNull(docComments.parentId),
        isNull(docComments.settledAt),
      ),
    );
  return row?.n ?? 0;
}
