import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { docs, docVersions, members } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { readableDocs } from "./access";
import { isDocId, readableDoc, recordDoc, type DocRow, type SaveOptions, type Tx } from "./docs";
import { DOC_MESSAGES, docLocked, docNotFound, docRefused, fail, type DocFailure } from "./messages";
import { docSchema, parseDoc, type DocJson } from "./schema";
import { held, replaceText, settled } from "./steps";

export const VERSION_RULES = {
  quietMinutes: 5,
  /** Of the text of the team. */
  keep: 50,
  /** Of each member, texts of their own that could not be joined. They never push out those of the team. */
  keepOwn: 5,
} as const;

/**
 * `keptVersion` of a row that was added with its values. Those become a version when somebody writes over them, and
 * not after five minutes, or a list with thousands of rows would have as many versions at once.
 */
export const ADDED = -2;

/** Leaves the newest versions of a doc, or of a member's own texts in it, and deletes the rest. */
async function trim(tx: Pick<Db, "delete" | "select">, docId: string, own?: string): Promise<void> {
  const old = await tx
    .select({ id: docVersions.id })
    .from(docVersions)
    .where(
      and(
        eq(docVersions.docId, docId),
        own ? and(eq(docVersions.kind, "own"), eq(docVersions.memberId, own)) : ne(docVersions.kind, "own"),
      ),
    )
    .orderBy(desc(docVersions.createdAt), desc(docVersions.id))
    .offset(own ? VERSION_RULES.keepOwn : VERSION_RULES.keep);
  if (old.length > 0)
    await tx.delete(docVersions).where(
      inArray(
        docVersions.id,
        old.map((v) => v.id),
      ),
    );
}

/** Keeps the text as it is now as a version, unless the newest one is the same. */
export async function keepVersion(tx: Tx, row: DocRow, now: Date): Promise<void> {
  if (row.version === row.keptVersion) return;
  await tx.insert(docVersions).values({
    docId: row.id,
    title: row.title,
    body: row.body,
    values: row.tableId ? row.values : null,
    memberId: row.updatedBy,
    createdAt: now,
  });
  await tx.update(docs).set({ keptVersion: row.version }).where(eq(docs.id, row.id));
  await trim(tx, row.id);
}

/** For the worker: keeps a version of each doc that changed and then rested for five minutes. */
export async function keepQuietVersions(db: Db, now: Date): Promise<number> {
  const rested = new Date(now.getTime() - VERSION_RULES.quietMinutes * 60_000);
  const due = and(
    isNull(docs.deletedAt),
    sql`${docs.version} <> ${docs.keptVersion}`,
    or(ne(docs.keptVersion, ADDED), ne(docs.version, 0)),
    or(lt(docs.updatedAt, rested), eq(docs.updatedAt, rested)),
  );
  const ids = await db.select({ id: docs.id }).from(docs).where(due).limit(200);
  let kept = 0;
  for (const { id } of ids) {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(docs)
        .where(and(eq(docs.id, id), due))
        .for("update");
      if (!row) return;
      await keepVersion(tx, row, now);
      kept += 1;
    });
  }
  return kept;
}

export type VersionItem = {
  id: string;
  title: string;
  /** Who changed the text last before it was kept. */
  by: string | null;
  /** A member's own text that could not be joined with that of the team. */
  own: boolean;
  createdAt: Date;
};

export async function listVersions(
  db: Db,
  session: GuardSession,
  docId: string,
): Promise<VersionItem[] | null> {
  if (!(await readableDoc(db, session, docId))) return null;
  const rows = await db
    .select({
      id: docVersions.id,
      title: docVersions.title,
      by: sql<string | null>`coalesce(nullif(${members.name}, ''), ${members.email})`,
      kind: docVersions.kind,
      createdAt: docVersions.createdAt,
    })
    .from(docVersions)
    .leftJoin(members, eq(members.id, docVersions.memberId))
    .where(eq(docVersions.docId, docId))
    .orderBy(desc(docVersions.createdAt), desc(docVersions.id));
  return rows.map(({ kind, ...row }) => ({ ...row, own: kind === "own" }));
}

export async function readVersion(
  db: Pick<Db, "select">,
  session: GuardSession,
  docId: string,
  versionId: string,
): Promise<{
  id: string;
  title: string;
  body: DocJson;
  values: Record<string, unknown> | null;
  tableId: string | null;
  createdAt: Date;
} | null> {
  if (!isDocId(docId) || !isDocId(versionId)) return null;
  const [row] = await db
    .select({
      id: docVersions.id,
      title: docVersions.title,
      body: docVersions.body,
      values: docVersions.values,
      tableId: docs.tableId,
      createdAt: docVersions.createdAt,
    })
    .from(docVersions)
    .innerJoin(docs, eq(docs.id, docVersions.docId))
    .where(and(eq(docVersions.id, versionId), eq(docVersions.docId, docId), readableDocs(session)));
  return row ? { ...row, body: row.body as DocJson } : null;
}

/** Puts an older text back, and what a row had in its table then. The text from before becomes a version first. */
export async function restoreVersion(
  db: Db,
  session: GuardSession,
  docId: string,
  versionId: string,
  options: SaveOptions = {},
): Promise<{ ok: true; version: number } | DocFailure> {
  if (!isDocId(docId)) return docNotFound();
  const stored = await db.transaction(async (tx) => {
    const row = await held(tx, session, docId);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    const wanted = await readVersion(tx, session, docId, versionId);
    if (!wanted) return fail(404, "version_gone", DOC_MESSAGES.versionGone);
    const now = options.now ?? new Date();
    await keepVersion(tx, row, now);
    const put = await replaceText(tx, session, row, docSchema().nodeFromJSON(wanted.body), now);
    if (!put.ok) return put;
    if (row.tableId && wanted.values)
      await tx
        .update(docs)
        .set({ values: wanted.values, updatedBy: session.member.id, updatedAt: now, keptVersion: -1 })
        .where(eq(docs.id, docId));
    await recordDoc(tx, session, row, "doc.version_restored", options);
    return put;
  });
  return settled(db, session, docId, stored, options);
}

/** Keeps the text of a member who was away for so long that it cannot be joined any more. */
export async function keepOwnText(
  db: Db,
  session: GuardSession,
  docId: string,
  body: unknown,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | DocFailure> {
  const row = await readableDoc(db, session, docId);
  if (!row) return docNotFound();
  const read = parseDoc(body);
  if (!read.ok) return docRefused(read.reason);
  const [made] = await db
    .insert(docVersions)
    .values({
      docId,
      title: row.title,
      body: read.json,
      memberId: session.member.id,
      kind: "own",
      createdAt: options.now ?? new Date(),
    })
    .returning({ id: docVersions.id });
  await trim(db, docId, session.member.id);
  return { ok: true, id: made!.id };
}
