import { createHash } from "node:crypto";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { Step, Transform } from "@tiptap/pm/transform";
import type { Node as DocNode } from "@tiptap/pm/model";
import type { Db } from "../db/client";
import { docReaders, docs, docSteps, members } from "../db/schema";
import { notifyLatest } from "../notifications/notify";
import type { GuardSession } from "../rbac/authorize";
import { readableDocs } from "./access";
import { derived, DOC_ROW, isDocId, readableDoc, type DocRow, type SaveOptions, type Tx } from "./docs";
import { DOC_MESSAGES, docLocked, docNotFound, docRefused, fail, type DocFailure } from "./messages";
import { docSchema, finishDoc, mentionsIn, numberBlocks, type DocBlock } from "./schema";
import { mentionTargets } from "./people";
import { settleTables, type TablesMoved } from "./table/shown";

/**
 * Writing together (design.md, D18). The text has a version, and each change is a numbered step. The server puts the
 * steps of everybody in one order; a page that is behind gets the missing ones, puts its own on top and sends again.
 */

export type SentStep = { step: unknown; client: string };
export type StepsAnswer =
  /** The steps are in, and this is the version now. */
  | { ok: true; version: number }
  /** Others were faster. Nothing was stored; these steps come first. */
  | { ok: false; status: 409; code: "behind"; version: number; steps: SentStep[]; message: string }
  /** Away for so long that the steps between are gone. */
  | { ok: false; status: 409; code: "too_far"; message: string }
  | DocFailure;

export const STEPS_AT_ONCE = 500;
const TOO_FAR =
  "The team changed this doc while you were away for a long time. Your text is kept as a version.";

const tooFar = () => ({
  ok: false as const,
  status: 409 as const,
  code: "too_far" as const,
  message: TOO_FAR,
});

export const isClient = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9]{8,32}$/.test(value);

/**
 * How a page is called to the others. Its own number is a secret between it and the server: a page takes steps with
 * its number for its own, so whoever knew it could write into the text of that page unseen.
 */
const calledAs = (client: string) => createHash("sha256").update(client).digest("hex").slice(0, 16);

/** The steps after `since`, or null when some of them are gone. Only its own steps carry the number of the page. */
async function stepsAfter(
  db: Pick<Db, "select">,
  id: string,
  since: number,
  version: number,
  page: string | null | undefined,
): Promise<SentStep[] | null> {
  const steps = await db
    .select({ step: docSteps.step, client: docSteps.client })
    .from(docSteps)
    .where(and(eq(docSteps.docId, id), gt(docSteps.version, since)))
    .orderBy(asc(docSteps.version));
  if (steps.length !== version - since) return null;
  return steps.map((s) => (s.client === page ? s : { ...s, client: calledAs(s.client) }));
}

/** Runs steps over a text. Null when one does not fit, or leaves something a doc cannot hold. */
export function applySteps(doc: DocNode, steps: readonly unknown[]): { doc: DocNode; steps: Step[] } | null {
  try {
    const read: Step[] = [];
    let next = doc;
    for (const json of steps) {
      const step = Step.fromJSON(docSchema(), json);
      const result = step.apply(next);
      if (!result.doc) return null;
      next = result.doc;
      read.push(step);
    }
    next.check();
    return { doc: next, steps: read };
  } catch {
    return null;
  }
}

/** `tables`: whether the text shows other tables now, which `settleTables` looks after once the change is in. */
export type Stored = { ok: true; version: number; tables: TablesMoved | null };

/** Stores a changed text with the steps that led to it. The caller holds the row. */
async function store(
  tx: Tx,
  session: GuardSession,
  row: DocRow,
  before: DocNode,
  change: { doc: DocNode; steps: Step[] },
  client: string,
  now: Date,
): Promise<Stored | DocFailure> {
  const read = finishDoc(change.doc);
  if (!read.ok) return docRefused(read.reason);
  const version = row.version + change.steps.length;
  await tx.insert(docSteps).values(
    change.steps.map((step, i) => ({
      docId: row.id,
      version: row.version + i + 1,
      step: step.toJSON(),
      client,
      createdAt: now,
    })),
  );
  const found = derived(read.json);
  await tx
    .update(docs)
    .set({ body: read.json, ...found, version, updatedBy: session.member.id, updatedAt: now })
    .where(eq(docs.id, row.id));
  // Looking through both texts for new names is only worth it when a step can have brought one.
  if (row.privateTo === null && change.steps.some((s) => JSON.stringify(s.toJSON()).includes('"person"')))
    await tellMentioned(tx, session, row, before, change.doc);
  const gone = row.tableIds.filter((id) => !found.tableIds.includes(id));
  const added = found.tableIds.filter((id) => !row.tableIds.includes(id));
  return { ok: true, version, tables: gone.length + added.length > 0 ? { gone, added } : null };
}

/** One notice for each member who is mentioned in a block that did not mention them before. */
async function tellMentioned(
  tx: Tx,
  session: GuardSession,
  row: DocRow,
  before: DocNode,
  after: DocNode,
): Promise<void> {
  const key = (m: { member: string; block: string | null }) => `${m.member} ${m.block ?? ""}`;
  const known = new Set(mentionsIn(before).map(key));
  const fresh = mentionsIn(after).filter((m) => !known.has(key(m)) && m.member !== session.member.id);
  if (fresh.length === 0) return;
  const reached = await mentionTargets(
    tx,
    fresh.map((m) => m.member),
  );
  const told = new Set<string>();
  for (const { member, block } of fresh) {
    // Somebody named in three lines at once looks once.
    if (!reached.has(member) || told.has(member)) continue;
    told.add(member);
    await notifyLatest(tx, {
      memberId: member,
      kind: "doc.mention",
      message: `${session.member.name || session.member.email} mentioned you in "${row.title || "Untitled"}".`,
      link: `/docs/${row.id}${block ? `#b-${block}` : ""}`,
    });
  }
}

/** The doc for a change that nobody else may come between. */
export const held = async (tx: Tx, session: GuardSession, id: string): Promise<DocRow | null> => {
  const [row] = await tx
    .select(DOC_ROW)
    .from(docs)
    .where(and(eq(docs.id, id), readableDocs(session)))
    .for("update");
  return row ?? null;
};

export async function addSteps(
  db: Db,
  session: GuardSession,
  id: string,
  input: { version: number; steps: readonly unknown[]; client: string },
  options: SaveOptions = {},
): Promise<StepsAnswer> {
  if (!isDocId(id)) return docNotFound();
  if (
    !isClient(input.client) ||
    !Number.isInteger(input.version) ||
    input.version < 0 ||
    input.steps.length === 0 ||
    input.steps.length > STEPS_AT_ONCE
  )
    return fail(400, "unknown", DOC_MESSAGES.unknown);
  const stored = await db.transaction(async (tx): Promise<StepsAnswer | Stored> => {
    const row = await held(tx, session, id);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    if (input.version > row.version) return fail(400, "unknown", DOC_MESSAGES.unknown);
    if (input.version < row.version) {
      const steps = await stepsAfter(tx, id, input.version, row.version, input.client);
      return steps
        ? {
            ok: false,
            status: 409,
            code: "behind",
            version: row.version,
            steps,
            message: "Others were faster.",
          }
        : tooFar();
    }
    const before = docSchema().nodeFromJSON(row.body);
    const change = applySteps(before, input.steps);
    if (!change) return fail(400, "unknown", DOC_MESSAGES.unknown);
    return store(tx, session, row, before, change, input.client, options.now ?? new Date());
  });
  return settled(db, session, id, stored, options);
}

/** Looks after the tables a stored change brought or took away, and gives the answer without them. */
export async function settled<T extends { ok: boolean }>(
  db: Db,
  session: GuardSession,
  id: string,
  stored: T | Stored,
  options: SaveOptions = {},
): Promise<Exclude<T, Stored> | { ok: true; version: number }> {
  if (!("tables" in stored)) return stored as Exclude<T, Stored>;
  if (stored.tables) await settleTables(db, session, id, stored.tables, options);
  return { ok: true, version: stored.version };
}

/**
 * Puts another text in the place of the one there, as a step that open pages get like any other. Only the blocks
 * between the first and the last difference are replaced, so whoever writes above or below them is not disturbed.
 */
export async function replaceText(
  tx: Tx,
  session: GuardSession,
  row: DocRow,
  text: DocNode,
  now: Date,
): Promise<Stored | DocFailure> {
  const before = docSchema().nodeFromJSON(row.body);
  const [old, fresh] = [before.children, text.children];
  const most = Math.min(old.length, fresh.length);
  let [above, below] = [0, 0];
  while (above < most && old[above]!.eq(fresh[above]!)) above++;
  while (below < most - above && old.at(-1 - below)!.eq(fresh.at(-1 - below)!)) below++;
  if (above === old.length && above === fresh.length) return { ok: true, version: row.version, tables: null };
  const size = (nodes: readonly DocNode[]) => nodes.reduce((sum, n) => sum + n.nodeSize, 0);
  const tr = new Transform(before);
  tr.replaceWith(
    size(old.slice(0, above)),
    before.content.size - size(old.slice(old.length - below)),
    fresh.slice(above, fresh.length - below),
  );
  return store(tx, session, row, before, { doc: tr.doc, steps: tr.steps }, "studio00", now);
}

/** Puts blocks at the end of a doc, for open pages like any other change. An empty line there makes room for them. */
export async function addAtEnd(
  db: Db,
  session: GuardSession,
  id: string,
  blocks: readonly DocBlock[],
  options: SaveOptions = {},
): Promise<{ ok: true; version: number } | DocFailure> {
  if (!isDocId(id)) return docNotFound();
  const stored = await db.transaction(async (tx) => {
    const row = await held(tx, session, id);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    const before = docSchema().nodeFromJSON(row.body);
    const added = numberBlocks(docSchema().nodeFromJSON({ type: "doc", content: blocks }));
    const last = before.lastChild!;
    const blank = last.type.name === "paragraph" && last.content.size === 0 ? last.nodeSize : 0;
    const tr = new Transform(before);
    tr.replaceWith(before.content.size - blank, before.content.size, added.content);
    const change = { doc: tr.doc, steps: tr.steps };
    return store(tx, session, row, before, change, "studio00", options.now ?? new Date());
  });
  return settled(db, session, id, stored, options);
}

export type DocReader = {
  client: string;
  memberId: string;
  name: string;
  anchor: number | null;
  head: number | null;
};
export type DocNews = {
  ok: true;
  version: number;
  steps: SentStep[];
  title: string;
  lockedBy: string | null;
  privateToMe: boolean;
  /** Everybody else who has it open. */
  others: DocReader[];
};

/** A page that asked within this time is there. It is longer than the longest pause between two questions. */
export const THERE_MS = 40_000;

export type NewsInput = {
  since: number;
  /** The page that asks. Without it nobody learns that the member is there. */
  client?: string | null;
  anchor?: number | null;
  head?: number | null;
};

/** What happened since a version, and who is there. */
export async function docNews(
  db: Db,
  session: GuardSession,
  id: string,
  input: NewsInput,
  options: SaveOptions = {},
): Promise<DocNews | Extract<StepsAnswer, { code: "too_far" }> | DocFailure> {
  const row = await readableDoc(db, session, id);
  if (!row) return docNotFound();
  const now = options.now ?? new Date();
  const steps =
    input.since >= row.version ? [] : await stepsAfter(db, id, input.since, row.version, input.client);
  if (!steps) return tooFar();
  if (isClient(input.client)) {
    const seen = {
      anchor: input.anchor ?? null,
      head: input.head ?? null,
      version: input.since,
      seenAt: now,
    };
    await db
      .insert(docReaders)
      .values({ docId: id, client: input.client, memberId: session.member.id, ...seen })
      .onConflictDoUpdate({
        target: [docReaders.docId, docReaders.client],
        set: seen,
        // A page cannot speak for that of somebody else.
        setWhere: eq(docReaders.memberId, session.member.id),
      });
  }
  const others = await db
    .select({
      client: docReaders.client,
      memberId: docReaders.memberId,
      name: sql<string>`coalesce(nullif(${members.name}, ''), ${members.email})`,
      anchor: docReaders.anchor,
      head: docReaders.head,
    })
    .from(docReaders)
    .innerJoin(members, eq(members.id, docReaders.memberId))
    .where(and(eq(docReaders.docId, id), gt(docReaders.seenAt, new Date(now.getTime() - THERE_MS))))
    .orderBy(asc(docReaders.client));
  const [locker] = row.lockedBy
    ? await db
        .select({ name: sql<string>`coalesce(nullif(${members.name}, ''), ${members.email})` })
        .from(members)
        .where(eq(members.id, row.lockedBy))
    : [];
  return {
    ok: true,
    version: row.version,
    steps,
    title: row.title,
    lockedBy: row.lockedAt ? (locker?.name ?? "Somebody") : null,
    privateToMe: row.privateTo !== null,
    others: others
      .filter((o) => o.client !== input.client)
      .map((o) => ({ ...o, client: calledAs(o.client) })),
  };
}

/** The page was closed. */
export async function leaveDoc(db: Db, session: GuardSession, id: string, client: string): Promise<void> {
  if (!isDocId(id) || !isClient(client)) return;
  await db
    .delete(docReaders)
    .where(
      and(
        eq(docReaders.docId, id),
        inArray(docReaders.client, [client]),
        eq(docReaders.memberId, session.member.id),
      ),
    );
}
