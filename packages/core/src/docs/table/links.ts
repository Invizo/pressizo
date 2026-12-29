import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { docRowLinks, docs } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { readableDocs } from "../access";
import { readableDoc, type SaveOptions } from "../docs";
import { docNotFound, fail, type DocFailure } from "../messages";
import { TABLE_LIMITS, VALUE_MESSAGES, type Column } from "./columns";
import { readTable, tableLocked } from "./tables";

/**
 * Rows of one table that belong to rows of another. Each pair stands once, and both tables have a column that reads
 * it from its own side, so a pair can never be there for one of them only.
 */

/** By column: the first linked rows, and how many there are. */
export type RowLinks = Record<string, { rows: { id: string; title: string }[]; total: number }>;

const sides = (column: Column) =>
  column.side === "b"
    ? { here: docRowLinks.b, there: docRowLinks.a }
    : { here: docRowLinks.a, there: docRowLinks.b };

/** The rows that these rows are linked to. A deleted one is left out, and is there again when it comes back. */
export async function linksOf(
  db: Pick<Db, "select">,
  session: GuardSession,
  columns: readonly Column[],
  ids: readonly string[],
  each: number = TABLE_LIMITS.links,
): Promise<Map<string, RowLinks>> {
  const found = new Map<string, RowLinks>();
  if (ids.length === 0) return found;
  for (const column of columns) {
    if (column.kind !== "rows") continue;
    const { here, there } = sides(column);
    const ranked = db
      .select({
        row: sql<string>`${here}`.as("row"),
        id: docs.id,
        title: docs.title,
        n: sql<number>`row_number() over (partition by ${here} order by ${docRowLinks.createdAt}, ${docs.id})`.as(
          "n",
        ),
        total: sql<number>`(count(*) over (partition by ${here}))::int`.as("total"),
      })
      .from(docRowLinks)
      .innerJoin(docs, eq(docs.id, there))
      .where(and(eq(docRowLinks.link, column.link ?? ""), inArray(here, [...ids]), readableDocs(session)))
      .as("ranked");
    const rows = await db
      .select()
      .from(ranked)
      .where(sql`${ranked.n} <= ${each}`)
      .orderBy(ranked.row, ranked.n);
    for (const { row, id, title, total } of rows) {
      const links = found.get(row) ?? {};
      (links[column.id] ??= { rows: [], total }).rows.push({ id, title });
      found.set(row, links);
    }
  }
  return found;
}

/** Links a row to rows of the other table of a column, or takes links away. Both tables show it. */
export async function linkRows(
  db: Db,
  session: GuardSession,
  id: string,
  change: { column: string; add?: readonly string[]; remove?: readonly string[] },
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  const doc = await readableDoc(db, session, id);
  if (!doc?.tableId) return docNotFound();
  const tableId = doc.tableId;
  return db.transaction(async (tx) => {
    const table = await readTable(tx, session, tableId, "share");
    if (!table) return docNotFound();
    if (table.doc.lockedAt) return tableLocked();
    const column = table.columns.find((c) => c.id === change.column && c.kind === "rows");
    const other = column ? await readTable(tx, session, column.table!) : null;
    if (!column || !other)
      return fail(409, "column_gone", "That column does not exist any more. Reload the page.");
    if (other.doc.lockedAt) return tableLocked();
    // Pairs of one column take turns, or two members could link the same rows from both ends and wait for each other.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`rows:${column.link}`}))`);
    const add = [...new Set(change.add ?? [])];
    const remove = [...new Set(change.remove ?? [])];
    const known = await tx
      .select({ id: docs.id })
      .from(docs)
      .where(and(eq(docs.tableId, other.doc.id), readableDocs(session), inArray(docs.id, [...add, id])));
    if (known.length !== add.length) return fail(422, "value", `${column.name}: ${VALUE_MESSAGES.rows}`);
    const { here, there } = sides(column);
    const mine = and(eq(docRowLinks.link, column.link!), eq(here, id));
    if (remove.length > 0) await tx.delete(docRowLinks).where(and(mine, inArray(there, remove)));
    const now = options.now ?? new Date();
    if (add.length > 0) {
      const [now_] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(docRowLinks)
        .where(mine);
      if (now_!.n + add.length > TABLE_LIMITS.links)
        return fail(409, "too_many", `One cell holds ${TABLE_LIMITS.links} rows of another table.`);
      await tx
        .insert(docRowLinks)
        .values(
          add.map((o) => ({
            link: column.link!,
            ...(column.side === "b" ? { a: o, b: id } : { a: id, b: o }),
            createdAt: now,
          })),
        )
        .onConflictDoNothing();
    }
    // Both tables are open somewhere, and find out by this.
    const touched = [id, ...add, ...remove].sort();
    await tx
      .update(docs)
      .set({ updatedAt: now })
      .where(and(inArray(docs.id, touched), readableDocs(session)));
    return { ok: true as const };
  });
}
