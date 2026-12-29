import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { docPins, docs, docTables, members } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { deletedReadableDocs, readableDocs } from "./access";
import { DOC_MESSAGES, docLocked, docNotFound, fail, type DocFailure } from "./messages";
import {
  DOC_LIMITS,
  emptyDoc,
  finishDoc,
  numberBlocks,
  parseDoc,
  refsIn,
  wordsOf,
  type DocJson,
} from "./schema";
import type { Column } from "./table/columns";

export type DocRow = typeof docs.$inferSelect;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type SaveOptions = { ip?: string | null; now?: Date };

export const isDocId = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export const cleanTitle = (title: string) =>
  title.trim().replace(/\s+/g, " ").slice(0, DOC_LIMITS.title).trim();

/** An entry in Activity. A doc that one member keeps for themselves has neither its title nor its number there. */
export async function recordDoc(
  tx: Pick<Db, "insert">,
  session: GuardSession,
  row: Pick<DocRow, "id" | "title" | "privateTo">,
  action: string,
  options: SaveOptions = {},
  details: Record<string, unknown> = {},
): Promise<void> {
  const hidden = row.privateTo !== null;
  await record(tx, {
    action,
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    targetType: "doc",
    targetId: hidden ? null : row.id,
    targetLabel: hidden ? "A private doc" : row.title || "Untitled",
    details,
  });
}

export type DocListItem = {
  id: string;
  /** For a doc in a row of a table: the table. */
  parentId: string | null;
  /** The row it stands in. */
  rowId: string | null;
  title: string;
  /** Its page shows a table. */
  table: boolean;
  privateToMe: boolean;
  locked: boolean;
  pinned: boolean;
  createdAt: Date;
  updatedAt: Date;
  /** Who changed it last, or null when that is not known any more. */
  updatedBy: string | null;
};

const nameOf = sql<string | null>`coalesce(nullif(${members.name}, ''), ${members.email})`;

/**
 * Every doc the member may open, in the order of the tree. No text is read. The rows of a table are docs too, but
 * they stand in their table and not here; a doc inside a row stands below the table.
 */
export async function listDocs(db: Db, session: GuardSession): Promise<DocListItem[]> {
  const above = alias(docs, "above");
  const rows = await db
    .select({
      id: docs.id,
      parentId: sql<string | null>`coalesce(${above.tableId}, ${docs.parentId})`,
      rowId: sql<string | null>`case when ${above.tableId} is not null then ${docs.parentId} end`,
      title: docs.title,
      table: sql<boolean>`${docTables.docId} is not null`,
      privateTo: docs.privateTo,
      lockedAt: docs.lockedAt,
      pinnedAt: docPins.createdAt,
      createdAt: docs.createdAt,
      updatedAt: docs.updatedAt,
      updatedBy: nameOf,
    })
    .from(docs)
    .leftJoin(docPins, and(eq(docPins.docId, docs.id), eq(docPins.memberId, session.member.id)))
    .leftJoin(members, eq(members.id, docs.updatedBy))
    .leftJoin(docTables, eq(docTables.docId, docs.id))
    .leftJoin(above, eq(above.id, docs.parentId))
    .where(and(readableDocs(session), isNull(docs.tableId)))
    .orderBy(asc(docs.position), asc(docs.createdAt), asc(docs.id));
  return rows.map(({ privateTo, lockedAt, pinnedAt, ...row }) => ({
    ...row,
    privateToMe: privateTo !== null,
    locked: lockedAt !== null,
    pinned: pinnedAt !== null,
  }));
}

const tableLock = (column: "locked_at" | "locked_by") =>
  sql`(select t.${sql.identifier(column)} from docs t where t.id = ${docs}.table_id)`;
/** A doc as it is read for a change: the lock of a table is also that of its rows, so nobody has to ask for both. */
export const DOC_ROW = {
  ...getTableColumns(docs),
  lockedAt: sql<Date | null>`coalesce(${docs.lockedAt}, ${tableLock("locked_at")})`.mapWith(docs.lockedAt),
  lockedBy: sql<
    string | null
  >`case when ${docs.lockedAt} is null then ${tableLock("locked_by")} else ${docs.lockedBy} end`,
};

export async function readableDoc(
  db: Pick<Db, "select">,
  session: GuardSession,
  id: string,
): Promise<DocRow | null> {
  if (!isDocId(id)) return null;
  const [row] = await db
    .select(DOC_ROW)
    .from(docs)
    .where(and(eq(docs.id, id), readableDocs(session)));
  return row ?? null;
}

export type DocView = {
  id: string;
  parentId: string | null;
  title: string;
  body: DocJson;
  version: number;
  privateToMe: boolean;
  /** Who locked it; null while it can be changed. */
  lockedBy: string | null;
  pinned: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Its page shows a table. */
  table: boolean;
  /** The table it is a row of. */
  tableId: string | null;
  /** The docs it is in, from the top. */
  path: { id: string; title: string }[];
};

async function namesOf(db: Db, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => x !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({ id: members.id, name: nameOf })
    .from(members)
    .where(inArray(members.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name ?? ""]));
}

export async function getDoc(db: Db, session: GuardSession, id: string): Promise<DocView | null> {
  const row = await readableDoc(db, session, id);
  if (!row) return null;
  const [names, path, pin, table] = await Promise.all([
    namesOf(db, [row.lockedBy, row.createdBy, row.updatedBy]),
    docPath(db, session, row.parentId),
    db
      .select({ docId: docPins.docId })
      .from(docPins)
      .where(and(eq(docPins.docId, id), eq(docPins.memberId, session.member.id))),
    db.select({ id: docTables.docId }).from(docTables).where(eq(docTables.docId, id)),
  ]);
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    body: row.body as DocJson,
    version: row.version,
    privateToMe: row.privateTo !== null,
    lockedBy: row.lockedAt ? (names.get(row.lockedBy ?? "") ?? "Somebody") : null,
    pinned: pin.length > 0,
    createdBy: names.get(row.createdBy ?? "") ?? null,
    updatedBy: names.get(row.updatedBy ?? "") ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    table: table.length > 0,
    tableId: row.tableId,
    path,
  };
}

/** The docs above, from the top down to and with `from`. */
async function docPath(db: Db, session: GuardSession, from: string | null) {
  const path: { id: string; title: string }[] = [];
  let next = from;
  while (next) {
    const [row] = await db
      .select({ id: docs.id, title: docs.title, parentId: docs.parentId })
      .from(docs)
      .where(and(eq(docs.id, next), readableDocs(session)));
    if (!row || path.some((p) => p.id === row.id)) break;
    path.unshift({ id: row.id, title: row.title });
    next = row.parentId;
  }
  return path;
}

/** Changes to the tree take turns, or two moves at once could put two docs into each other. */
export const holdTree = (tx: Tx) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('studio_docs_tree'))`);

type Branch = Pick<DocRow, "id" | "title" | "createdBy" | "lockedAt" | "deletedAt" | "privateTo">;

/** A doc and everything inside it, also what was deleted there. Call it only with a doc the member may open. */
async function branchOf(tx: Tx, id: string): Promise<Branch[]> {
  const found = await tx.execute<{ id: string }>(sql`
    with recursive inside as (
      select id from docs where id = ${id}
      union select d.id from docs d join inside on d.parent_id = inside.id
    ) select id from inside`);
  return tx
    .select({
      id: docs.id,
      title: docs.title,
      createdBy: docs.createdBy,
      lockedAt: docs.lockedAt,
      deletedAt: docs.deletedAt,
      privateTo: docs.privateTo,
    })
    .from(docs)
    .where(
      inArray(
        docs.id,
        found.map((r) => r.id),
      ),
    );
}

/** The docs of one parent. The rows of a table are in the order of its views and not among them. */
const inside = (parentId: string | null) =>
  and(
    parentId ? eq(docs.parentId, parentId) : isNull(docs.parentId),
    isNull(docs.deletedAt),
    isNull(docs.tableId),
  );

/** Puts a doc between the others of its parent, before one of them or at the end, and counts them again. */
async function place(tx: Tx, id: string, parentId: string | null, before: string | null): Promise<void> {
  const others = (
    await tx
      .select({ id: docs.id })
      .from(docs)
      .where(inside(parentId))
      .orderBy(asc(docs.position), asc(docs.createdAt), asc(docs.id))
  )
    .map((r) => r.id)
    .filter((other) => other !== id);
  const at = before ? others.indexOf(before) : -1;
  others.splice(at < 0 ? others.length : at, 0, id);
  await tx.execute(sql`
    update docs set position = o.position from (
      select value::uuid as id, (ordinality - 1)::int as position
      from jsonb_array_elements_text(${JSON.stringify(others)}::jsonb) with ordinality
    ) o where docs.id = o.id and docs.position <> o.position`);
}

/** What is stored beside a text so that it can be searched and its files found. */
export function derived(body: DocJson): Pick<DocRow, "plain" | "mediaIds" | "tableIds"> {
  const { media, tables } = refsIn(body);
  return { plain: wordsOf(body), mediaIds: media, tableIds: tables };
}

export type NewDoc = {
  title?: string;
  parentId?: string | null;
  /** Only for a doc at the top; one inside another belongs to whom that one belongs to. */
  privateToMe?: boolean;
  /** A text to start with, checked here. */
  body?: unknown;
  /** The doc it goes in front of; at the end when absent. */
  before?: string | null;
};

export async function createDoc(
  db: Pick<Db, "transaction">,
  session: GuardSession,
  input: NewDoc,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | DocFailure> {
  let body = emptyDoc();
  if (input.body !== undefined) {
    const given = parseDoc(input.body);
    const read = given.ok ? finishDoc(numberBlocks(given.doc)) : given;
    if (!read.ok)
      return read.reason === "too_large"
        ? fail(413, "too_large", DOC_MESSAGES.tooLarge)
        : fail(400, "unknown", DOC_MESSAGES.unknown);
    body = read.json;
  }
  return db.transaction(async (tx) => {
    await holdTree(tx);
    const parent = input.parentId ? await readableDoc(tx, session, input.parentId) : null;
    if (input.parentId && !parent) return fail(404, "place_gone", DOC_MESSAGES.placeGone);
    const now = options.now ?? new Date();
    const [row] = await tx
      .insert(docs)
      .values({
        title: cleanTitle(input.title ?? ""),
        parentId: parent?.id ?? null,
        privateTo: parent ? parent.privateTo : input.privateToMe ? session.member.id : null,
        body,
        ...derived(body),
        // A text it starts with is not in the versions yet, so replacing it must keep it.
        ...(input.body === undefined ? {} : { keptVersion: -1 }),
        createdBy: session.member.id,
        updatedBy: session.member.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await place(tx, row!.id, row!.parentId, input.before ?? null);
    await recordDoc(tx, session, row!, "doc.created", options);
    return { ok: true as const, id: row!.id };
  });
}

export async function renameDoc(
  db: Db,
  session: GuardSession,
  id: string,
  title: string,
  options: SaveOptions = {},
): Promise<{ ok: true; title: string } | DocFailure> {
  const row = await readableDoc(db, session, id);
  if (!row) return docNotFound();
  if (row.lockedAt) return docLocked();
  const next = cleanTitle(title);
  if (next === row.title) return { ok: true, title: next };
  // Asked once more in the change itself: it may have been locked, deleted or kept private since.
  const changed = await db
    .update(docs)
    .set({ title: next, updatedBy: session.member.id, updatedAt: options.now ?? new Date() })
    .where(and(eq(docs.id, id), readableDocs(session), isNull(docs.lockedAt)))
    .returning({ id: docs.id });
  if (changed.length > 0) return { ok: true, title: next };
  return (await readableDoc(db, session, id)) ? docLocked() : docNotFound();
}

export type DocMove = {
  parentId: string | null;
  /** The doc it goes in front of; at the end when absent. */
  before?: string | null;
  /** The member knows that the team sees it from then on. */
  share?: boolean;
};

export async function moveDoc(
  db: Db,
  session: GuardSession,
  id: string,
  to: DocMove,
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  return db.transaction(async (tx) => {
    await holdTree(tx);
    const row = await readableDoc(tx, session, id);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    if (row.tableId) return fail(409, "row_stays", DOC_MESSAGES.rowStays);
    const parent = to.parentId ? await readableDoc(tx, session, to.parentId) : null;
    if (to.parentId && !parent) return fail(404, "place_gone", DOC_MESSAGES.placeGone);
    const branch = await branchOf(tx, id);
    if (parent && branch.some((b) => b.id === parent.id))
      return fail(409, "into_itself", DOC_MESSAGES.intoItself);
    const privateTo = parent ? parent.privateTo : row.privateTo;
    if (row.privateTo && !privateTo && !to.share)
      return fail(409, "will_be_shared", DOC_MESSAGES.willBeShared);
    const kept = !row.privateTo && privateTo ? outOfSight(session, branch) : null;
    if (kept) return kept;
    const linked = privateTo === row.privateTo ? null : await linkedOutside(tx, session, branch);
    if (linked) return linked;
    if (row.parentId !== to.parentId)
      await tx
        .update(docs)
        .set({ parentId: parent?.id ?? null })
        .where(eq(docs.id, id));
    // Somebody gave it a place of its own.
    if (row.parentId !== to.parentId) await standsAlone(tx, id);
    if (privateTo !== row.privateTo) await setPrivate(tx, branch, privateTo);
    await place(tx, id, parent?.id ?? null, to.before ?? null);
    if (row.parentId !== (parent?.id ?? null))
      await recordDoc(tx, session, { ...row, privateTo }, "doc.moved", options);
    return { ok: true as const };
  });
}

/** Why docs of the team cannot become the docs of one member. */
function outOfSight(session: GuardSession, branch: Branch[]): DocFailure | null {
  if (!branch.every((b) => b.createdBy === session.member.id))
    return fail(409, "others_wrote", DOC_MESSAGES.othersWrote);
  return lockedIn(branch);
}

function lockedIn(branch: Branch[]): DocFailure | null {
  const held = branch.find((b) => b.lockedAt);
  return held ? fail(409, "locked", DOC_MESSAGES.lockedInside(held.title || "Untitled")) : null;
}

/**
 * Two linked tables show each other's rows and share a column, so the same members have to see both. Refuses to give
 * these docs other readers while a table among them is linked to one that stays as it is.
 */
async function linkedOutside(tx: Tx, session: GuardSession, branch: Branch[]): Promise<DocFailure | null> {
  const ids = branch.map((b) => b.id);
  const tables = await tx
    .select({ id: docTables.docId, columns: docTables.columns })
    .from(docTables)
    .where(inArray(docTables.docId, ids));
  const outside = new Map<string, string>();
  for (const table of tables)
    for (const column of table.columns as Column[])
      if (column.table && !ids.includes(column.table)) outside.set(column.table, table.id);
  if (outside.size === 0) return null;
  const [other] = await tx
    .select({ id: docs.id, title: docs.title })
    .from(docs)
    .where(
      and(
        inArray(docs.id, [...outside.keys()]),
        // A deleted one can come back.
        or(readableDocs(session), deletedReadableDocs(session)),
      ),
    )
    .limit(1);
  if (!other) return null;
  const table = branch.find((b) => b.id === outside.get(other.id))!;
  const names = [table.title, other.title].map((title) => title || "Untitled") as [string, string];
  return fail(409, "linked_table", DOC_MESSAGES.tablesLinked(...names));
}

const setPrivate = (tx: Tx, branch: Branch[], privateTo: string | null) =>
  tx
    .update(docs)
    .set({ privateTo })
    .where(
      inArray(
        docs.id,
        branch.map((b) => b.id),
      ),
    );

/**
 * Keeps a doc for the member alone, or gives it to the team. Either way it stands at the top after that, because docs
 * inside a doc belong to whom that one belongs to.
 */
export async function keepForMe(
  db: Db,
  session: GuardSession,
  id: string,
  mine: boolean,
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  return db.transaction(async (tx) => {
    await holdTree(tx);
    const row = await readableDoc(tx, session, id);
    if (!row) return docNotFound();
    if ((row.privateTo !== null) === mine) return { ok: true as const };
    if (row.lockedAt) return docLocked();
    if (row.tableId) return fail(409, "row_stays", DOC_MESSAGES.rowStays);
    const branch = await branchOf(tx, id);
    const kept = (mine ? outOfSight(session, branch) : null) ?? (await linkedOutside(tx, session, branch));
    if (kept) return kept;
    const privateTo = mine ? session.member.id : null;
    await tx.update(docs).set({ parentId: null }).where(eq(docs.id, id));
    await setPrivate(tx, branch, privateTo);
    await place(tx, id, null, null);
    await recordDoc(tx, session, { ...row, privateTo }, mine ? "doc.kept_private" : "doc.shared", options);
    return { ok: true as const };
  });
}

/** Call it only for a member with DOC_LOCK_PERMISSION. */
export async function lockDoc(
  db: Db,
  session: GuardSession,
  id: string,
  on: boolean,
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  const row = await readableDoc(db, session, id);
  if (!row) return docNotFound();
  if ((row.lockedAt !== null) === on) return { ok: true };
  const table = row.tableId ? await readableDoc(db, session, row.tableId) : null;
  if (table?.lockedAt) return fail(409, "locked", DOC_MESSAGES.rowLocked);
  await db
    .update(docs)
    .set({ lockedAt: on ? (options.now ?? new Date()) : null, lockedBy: on ? session.member.id : null })
    .where(eq(docs.id, id));
  await recordDoc(db, session, row, on ? "doc.locked" : "doc.unlocked", options);
  return { ok: true };
}

export async function pinDoc(
  db: Db,
  session: GuardSession,
  id: string,
  on: boolean,
): Promise<{ ok: true } | DocFailure> {
  if (!(await readableDoc(db, session, id))) return docNotFound();
  if (on) await db.insert(docPins).values({ memberId: session.member.id, docId: id }).onConflictDoNothing();
  else await db.delete(docPins).where(and(eq(docPins.memberId, session.member.id), eq(docPins.docId, id)));
  return { ok: true };
}

/** Deletes a doc with everything inside. It can be brought back for 30 days. */
export async function deleteDoc(
  db: Db,
  session: GuardSession,
  id: string,
  options: SaveOptions = {},
): Promise<{ ok: true; inside: number } | DocFailure> {
  return db.transaction(async (tx) => {
    await holdTree(tx);
    const row = await readableDoc(tx, session, id);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    await homesElsewhere(tx, id);
    const gone = await deleteBranch(tx, id, options.now ?? new Date());
    if (!gone.ok) return gone;
    await recordDoc(tx, session, row, "doc.deleted", options, { inside: gone.inside });
    return gone;
  });
}

/** A table that a member moved or brought back does not go with the text it was made in any more. */
const standsAlone = (tx: Tx, id: string) =>
  tx.update(docTables).set({ inText: false }).where(eq(docTables.docId, id));

/** Marks a doc and everything inside it as deleted together. The caller holds the tree and may open the doc. */
export async function deleteBranch(
  tx: Tx,
  id: string,
  now: Date,
): Promise<{ ok: true; inside: number } | DocFailure> {
  const branch = (await branchOf(tx, id)).filter((b) => b.deletedAt === null);
  const kept = lockedIn(branch);
  if (kept) return kept;
  await tx
    .update(docs)
    .set({ deletedAt: now, deletedWith: id })
    .where(
      inArray(
        docs.id,
        branch.map((b) => b.id),
      ),
    );
  return { ok: true, inside: branch.length - 1 };
}

/** A table that was made in the text of this doc, or inside it, goes to another doc that shows it too. */
async function homesElsewhere(tx: Tx, id: string): Promise<void> {
  const branch = await branchOf(tx, id);
  const ids = branch.map((b) => b.id);
  const tables = await tx
    .select({ id: docTables.docId })
    .from(docTables)
    .where(and(eq(docTables.inText, true), inArray(docTables.docId, ids)));
  for (const table of tables) {
    if (table.id === id) continue;
    const home = await shownIn(tx, table.id, branch.find((b) => b.id === table.id)!.privateTo, ids);
    if (home) await tx.update(docs).set({ parentId: home }).where(eq(docs.id, table.id));
  }
}

/** A doc whose text shows a table and that the same members see, but none of `except`. */
export async function shownIn(
  tx: Tx,
  tableId: string,
  privateTo: string | null,
  except: readonly string[] = [],
): Promise<string | null> {
  const [found] = await tx
    .select({ id: docs.id })
    .from(docs)
    .where(
      and(
        isNull(docs.deletedAt),
        arrayContains(docs.tableIds, [tableId]),
        privateTo ? eq(docs.privateTo, privateTo) : isNull(docs.privateTo),
        except.length > 0 ? notInArray(docs.id, [...except]) : undefined,
      ),
    )
    .orderBy(asc(docs.createdAt))
    .limit(1);
  return found?.id ?? null;
}

export type DeletedDoc = {
  id: string;
  title: string;
  inside: number;
  /** The table it was a row of. */
  rowOf: string | null;
  deletedAt: Date;
  privateToMe: boolean;
};

/** What was deleted, the last first. Docs that went with another one are only counted. */
export async function listDeletedDocs(db: Db, session: GuardSession): Promise<DeletedDoc[]> {
  const above = alias(docs, "above");
  const rows = await db
    .select({
      id: docs.id,
      title: docs.title,
      rowOf: above.title,
      deletedAt: docs.deletedAt,
      privateTo: docs.privateTo,
      inside: sql<number>`(select count(*)::int - 1 from docs d where d.deleted_with = ${docs}.id)`,
    })
    .from(docs)
    .leftJoin(above, eq(above.id, docs.tableId))
    .where(and(deletedReadableDocs(session), eq(docs.deletedWith, docs.id)))
    .orderBy(desc(docs.deletedAt), asc(docs.id));
  return rows.map(({ privateTo, deletedAt, ...row }) => ({
    ...row,
    deletedAt: deletedAt!,
    privateToMe: privateTo !== null,
  }));
}

export async function restoreDoc(
  db: Db,
  session: GuardSession,
  id: string,
  options: SaveOptions = {},
): Promise<{ ok: true; /** Its place was gone. */ atTop: boolean } | DocFailure> {
  if (!isDocId(id)) return docNotFound();
  return db.transaction(async (tx) => {
    await holdTree(tx);
    const [row] = await tx
      .select()
      .from(docs)
      .where(and(eq(docs.id, id), eq(docs.deletedWith, id), deletedReadableDocs(session)));
    if (!row) return docNotFound();
    const parent = row.parentId ? await readableDoc(tx, session, row.parentId) : null;
    if (row.tableId && !parent) return fail(409, "table_gone", DOC_MESSAGES.rowTableGone);
    if (row.tableId && parent?.lockedAt) return fail(409, "locked", DOC_MESSAGES.tableLocked);
    const privateTo = parent ? parent.privateTo : row.privateTo;
    await tx
      .update(docs)
      .set({ deletedAt: null, deletedWith: null, privateTo })
      .where(eq(docs.deletedWith, id));
    if (!parent) await tx.update(docs).set({ parentId: null }).where(eq(docs.id, id));
    if (!row.tableId) await place(tx, id, parent?.id ?? null, null);
    await standsAlone(tx, id);
    await recordDoc(tx, session, { ...row, privateTo }, "doc.restored", options);
    return { ok: true as const, atTop: row.parentId !== null && !parent };
  });
}

export type FoundDoc = {
  id: string;
  parentId: string | null;
  title: string;
  table: boolean;
  /** The words around the place in the text, or "" when only the title has them. */
  excerpt: string;
  /** The table it is a row of. */
  tableId: string | null;
  rowOf: string | null;
  privateToMe: boolean;
  locked: boolean;
  updatedAt: Date;
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Docs with these words in the title or the text. Titles come first, then the last changed. */
export async function searchDocs(
  db: Db,
  session: GuardSession,
  search: string,
  limit = 20,
  only: { tables?: boolean; /** null: at the top. */ inside?: string | null } = {},
): Promise<FoundDoc[]> {
  const words = search.trim().slice(0, 100);
  if (!words) return [];
  const like = `%${escapeLike(words)}%`;
  const inTitle = sql<boolean>`${docs.title} ilike ${like}`;
  const above = alias(docs, "above");
  const at = sql`position(lower(${words}) in lower(${docs.plain}))`;
  const rows = await db
    .select({
      id: docs.id,
      parentId: docs.parentId,
      title: docs.title,
      table: sql<boolean>`${docTables.docId} is not null`,
      tableId: docs.tableId,
      privateTo: docs.privateTo,
      lockedAt: docs.lockedAt,
      updatedAt: docs.updatedAt,
      excerpt: sql<string>`case when ${at} > 0 then substr(${docs.plain}, greatest(${at} - 60, 1), 200) else '' end`,
      cut: sql<boolean>`${at} > 61`,
      rowOf: above.title,
    })
    .from(docs)
    .leftJoin(above, eq(above.id, docs.tableId))
    .leftJoin(docTables, eq(docTables.docId, docs.id))
    .where(
      and(
        readableDocs(session),
        sql`(${inTitle} or ${docs.plain} ilike ${like})`,
        only.tables ? isNotNull(docTables.docId) : undefined,
        only.inside === undefined
          ? undefined
          : only.inside === null
            ? isNull(docs.parentId)
            : eq(docs.parentId, only.inside),
      ),
    )
    .orderBy(desc(inTitle), desc(docs.updatedAt), asc(docs.id))
    .limit(Math.min(Math.max(limit, 1), 50));
  return rows.map(({ privateTo, lockedAt, cut, excerpt, ...row }) => ({
    ...row,
    locked: lockedAt !== null,
    excerpt: (cut ? excerpt.replace(/^\S*\s/, "") : excerpt).replace(/\s+/g, " ").trim(),
    privateToMe: privateTo !== null,
  }));
}
