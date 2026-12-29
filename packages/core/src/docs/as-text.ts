import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { docs } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { cleanTitle, getDoc, isDocId, recordDoc, type DocView, type SaveOptions, type Tx } from "./docs";
import { docToMarkdown, markdownToDoc, type NameLookup } from "./markdown";
import { DOC_MESSAGES, docLocked, docNotFound, fail, type DocFailure } from "./messages";
import { docNames, type DocNames } from "./names";
import { rewriteDoc } from "./rewrite";
import { docSchema, numberBlocks, refsIn, type DocJson } from "./schema";
import { addAtEnd, held, replaceText, settled, type Stored } from "./steps";
import { keepVersion } from "./versions";

/** Docs as Markdown, for connected tools and the assistant. Which docs they reach is decided in access.ts. */

/** The names a member may read, for a text that is written out. */
export function lookupFrom(names: DocNames): NameLookup {
  const nameOf = (entry: { state: string; name?: string; title?: string } | undefined) =>
    entry?.state === "ok" ? (entry.name ?? entry.title ?? "") : null;
  return {
    person: (id) => nameOf(names.people[id]),
    doc: (id) => nameOf(names.docs[id]),
    post: (kind, id) => nameOf(names[kind][id]),
  };
}

const namesIn = async (db: Db, session: GuardSession, body: DocJson) =>
  lookupFrom(await docNames(db, session, refsIn(body)));

/** A text of a doc, a version or a template as Markdown, with the names this member may read. */
export const bodyText = async (db: Db, session: GuardSession, body: DocJson): Promise<string> =>
  docToMarkdown(body, { for: "tool", names: await namesIn(db, session, body) }).markdown;

export async function readDocText(
  db: Db,
  session: GuardSession,
  id: string,
): Promise<{ doc: DocView; text: string } | null> {
  const doc = await getDoc(db, session, id);
  return doc ? { doc, text: await bodyText(db, session, doc.body) } : null;
}

/**
 * Gives a doc another title, another text or both. `version` is the one that was read: when somebody wrote since, it
 * is refused. The text from before becomes a version, so a person can bring it back.
 */
export async function writeDocText(
  db: Db,
  session: GuardSession,
  id: string,
  change: { version: number; title?: string; text?: string },
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  if (!isDocId(id)) return docNotFound();
  // Read outside, because a transaction is no place for the names of posts and people. The version guards both.
  const doc = await getDoc(db, session, id);
  if (!doc) return docNotFound();
  const text =
    change.text === undefined
      ? null
      : rewriteDoc(doc.body, change.text, await namesIn(db, session, doc.body));
  const now = options.now ?? new Date();
  let tables: Stored | null = null;
  const written = await db.transaction(async (tx: Tx) => {
    const row = await held(tx, session, id);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    if (row.version !== change.version || doc.version !== change.version)
      return fail(409, "behind", DOC_MESSAGES.behind);
    if (text) {
      await keepVersion(tx, row, now);
      const put = await replaceText(tx, session, row, numberBlocks(docSchema().nodeFromJSON(text)), now);
      if (!put.ok) return put;
      tables = put;
    }
    const title = change.title === undefined ? row.title : cleanTitle(change.title);
    if (title !== row.title)
      await tx
        .update(docs)
        .set({ title, updatedBy: session.member.id, updatedAt: now })
        .where(eq(docs.id, id));
    await recordDoc(tx, session, { ...row, title }, "doc.changed", options);
    return { ok: true as const };
  });
  if (written.ok && tables) await settled(db, session, id, tables, options);
  return written;
}

/** Adds to the end of a doc. It takes nothing away, so nobody has to have read the newest text for it. */
export async function addDocText(
  db: Db,
  session: GuardSession,
  id: string,
  text: string,
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  const doc = await getDoc(db, session, id);
  if (!doc) return docNotFound();
  const added = await addAtEnd(db, session, id, markdownToDoc(text, { studio: true }).content, options);
  if (!added.ok) return added;
  await recordDoc(
    db,
    session,
    { ...doc, privateTo: doc.privateToMe ? session.member.id : null },
    "doc.changed",
    options,
  );
  return { ok: true };
}
