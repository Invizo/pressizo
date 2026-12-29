import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { docs, ideas } from "../db/schema";
import { mayWriteDocs, readableDocs } from "../docs/access";
import { cleanTitle, createDoc, readableDoc, type SaveOptions } from "../docs/docs";
import { markdownToDoc } from "../docs/markdown";
import type { DocFailure } from "../docs/messages";
import { templateBody } from "../docs/templates";
import type { GuardSession } from "../rbac/authorize";
import { planReaches } from "./access";
import { ideaTitle } from "./idea-text";
import { getIdea, IDEA_MESSAGES, type IdeaFailure } from "./ideas";

/** The brief of an idea is a doc: the idea names it, and whoever may open both gets from one to the other. */

export type BriefLink = { id: string; title: string };

/** The brief of each of these ideas that has one the member may open, by idea. */
export async function briefsOf(
  db: Db,
  session: GuardSession,
  rows: readonly { id: string; docId: string | null }[],
): Promise<Map<string, BriefLink>> {
  const wanted = rows.flatMap((r) => (r.docId ? [r.docId] : []));
  if (wanted.length === 0 || !mayWriteDocs(session)) return new Map();
  const found = await db
    .select({ id: docs.id, title: docs.title })
    .from(docs)
    .where(and(inArray(docs.id, wanted), readableDocs(session)));
  const byDoc = new Map(found.map((d) => [d.id, d]));
  return new Map(
    rows.flatMap((r) => {
      const doc = r.docId ? byDoc.get(r.docId) : undefined;
      return doc ? [[r.id, doc] as const] : [];
    }),
  );
}

/** The idea this doc is the brief for, when it is one the member plans with. */
export async function ideaOfBrief(db: Db, session: GuardSession, docId: string): Promise<BriefLink | null> {
  const rows = await db.select().from(ideas).where(eq(ideas.docId, docId)).orderBy(ideas.createdAt);
  const row = rows.find((r) => planReaches(session, r));
  return row ? { id: row.id, title: ideaTitle(row.text) } : null;
}

/** Where the team keeps its briefs: beside the newest one. */
async function placeForBriefs(db: Db, session: GuardSession): Promise<string | null> {
  const [last] = await db
    .select({ parentId: docs.parentId })
    .from(ideas)
    .innerJoin(docs, eq(docs.id, ideas.docId))
    .where(and(isNotNull(ideas.docId), isNull(docs.privateTo), readableDocs(session)))
    .orderBy(desc(docs.createdAt))
    .limit(1);
  const parent = last?.parentId ? await readableDoc(db, session, last.parentId) : null;
  return parent?.id ?? null;
}

class TakenError extends Error {}

/**
 * Makes the brief of an idea from the template, with the words of the idea on top. When there is one already, that one
 * is the answer, also when somebody else made it in the same moment.
 */
export async function writeBrief(
  db: Db,
  session: GuardSession,
  ideaId: string,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string; existing: boolean } | IdeaFailure | DocFailure> {
  const idea = await getIdea(db, session, ideaId);
  if (!idea) return { ok: false, status: 404, code: "not_found", message: IDEA_MESSAGES.notFound };
  const there = (await briefsOf(db, session, [idea])).get(idea.id);
  if (there) return { ok: true, id: there.id, existing: true };
  const [template, parentId] = await Promise.all([
    templateBody(db, "studio:brief"),
    placeForBriefs(db, session),
  ]);
  const said = markdownToDoc(`## The idea\n\n${idea.text}`);
  const body = { type: "doc", content: [...said.content, ...(template?.body.content ?? [])] };
  try {
    return await db.transaction(async (tx) => {
      const made = await createDoc(
        tx,
        session,
        { title: cleanTitle(`Brief: ${ideaTitle(idea.text)}`), body, parentId },
        options,
      );
      if (!made.ok) return made;
      const [linked] = await tx
        .update(ideas)
        .set({ docId: made.id })
        .where(and(eq(ideas.id, idea.id), idea.docId ? eq(ideas.docId, idea.docId) : isNull(ideas.docId)))
        .returning({ id: ideas.id });
      if (!linked) throw new TakenError();
      return { ok: true as const, id: made.id, existing: false };
    });
  } catch (error) {
    if (!(error instanceof TakenError)) throw error;
    return writeBrief(db, session, ideaId, options);
  }
}
