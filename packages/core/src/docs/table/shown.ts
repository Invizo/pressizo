import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../../db/client";
import { docs, docTables } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { deletedReadableDocs, readableDocs } from "../access";
import { deleteBranch, holdTree, recordDoc, shownIn, type SaveOptions, type Tx } from "../docs";

/**
 * A table that was made inside a text lives as long as a text shows it (design.md, D31). When its last block is
 * deleted it goes to the deleted docs with its rows, and it comes back with the block: after "Undo", or when a block
 * was cut out here and put in elsewhere.
 */

export type TablesMoved = {
  /** Tables the text does not show any more. */
  gone: string[];
  added: string[];
};

/** Runs after the text was stored, in a transaction of its own, because it takes its turn with moves in the tree. */
export async function settleTables(
  db: Db,
  session: GuardSession,
  docId: string,
  moved: TablesMoved,
  options: SaveOptions = {},
): Promise<void> {
  await db.transaction(async (tx) => {
    await holdTree(tx);
    for (const id of moved.gone) await goneFrom(tx, session, docId, id, options);
    if (moved.added.length > 0) await addedTo(tx, session, docId, moved.added, options);
  });
}

async function goneFrom(
  tx: Tx,
  session: GuardSession,
  docId: string,
  id: string,
  options: SaveOptions,
): Promise<void> {
  const [table] = await tx
    .select({ id: docs.id, title: docs.title, parentId: docs.parentId, privateTo: docs.privateTo })
    .from(docs)
    .innerJoin(docTables, eq(docTables.docId, docs.id))
    .where(and(eq(docs.id, id), eq(docTables.inText, true), readableDocs(session)));
  if (!table) return;
  const home = await shownIn(tx, id, table.privateTo);
  if (home) {
    if (table.parentId === docId && home !== docId)
      await tx.update(docs).set({ parentId: home }).where(eq(docs.id, id));
    return;
  }
  const done = await deleteBranch(tx, id, options.now ?? new Date());
  if (done.ok) await recordDoc(tx, session, table, "doc.deleted", options, { inside: done.inside });
}

async function addedTo(
  tx: Tx,
  session: GuardSession,
  docId: string,
  ids: string[],
  options: SaveOptions,
): Promise<void> {
  const [doc] = await tx
    .select({ privateTo: docs.privateTo })
    .from(docs)
    .where(and(eq(docs.id, docId), readableDocs(session)));
  if (!doc) return;
  const mine = and(inArray(docs.id, ids), eq(docTables.inText, true));
  const known = {
    id: docs.id,
    title: docs.title,
    parentId: docs.parentId,
    privateTo: docs.privateTo,
  };
  const deleted = await tx
    .select(known)
    .from(docs)
    .innerJoin(docTables, eq(docTables.docId, docs.id))
    .where(and(mine, eq(docs.deletedWith, docs.id), deletedReadableDocs(session)));
  for (const table of deleted) {
    // One that others do not see stays out of a doc that they see.
    const parentId = table.privateTo === doc.privateTo ? docId : null;
    await tx.update(docs).set({ deletedAt: null, deletedWith: null }).where(eq(docs.deletedWith, table.id));
    await tx.update(docs).set({ parentId }).where(eq(docs.id, table.id));
    await recordDoc(tx, session, table, "doc.restored", options);
  }
  const alive = await tx
    .select(known)
    .from(docs)
    .innerJoin(docTables, eq(docTables.docId, docs.id))
    .where(and(mine, readableDocs(session)));
  for (const table of alive) {
    if (table.parentId === docId || table.privateTo !== doc.privateTo) continue;
    const [home] = table.parentId
      ? await tx
          .select({ tableIds: docs.tableIds })
          .from(docs)
          .where(and(eq(docs.id, table.parentId), readableDocs(session)))
      : [];
    if (!home?.tableIds.includes(table.id))
      await tx.update(docs).set({ parentId: docId }).where(eq(docs.id, table.id));
  }
}
