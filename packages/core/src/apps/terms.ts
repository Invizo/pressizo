import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { FIELD_LIMITS } from "../blog/draft";
import type { Db } from "../db/client";
import { apps, appTerms, posts, postSites } from "../db/schema";
import { UUID } from "../tools/tokens";
import type { SwitchActor } from "./switches";
import { TERM_KINDS, type AppTerm, type TermKind } from "./term-kinds";

type Refused = {
  ok: false;
  status: 404 | 409 | 422;
  code: "not_found" | "taken" | "name" | "kind";
  message: string;
};
export type TermResult = { ok: true; term: AppTerm } | Refused;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const NO_APP: Refused = {
  ok: false,
  status: 404,
  code: "not_found",
  message: "That app is not in the Studio. Refresh the apps first.",
};
const NO_TERM: Refused = {
  ok: false,
  status: 404,
  code: "not_found",
  message: "It is not in the list any more. Somebody may have removed it.",
};

const columns = { id: appTerms.id, kind: appTerms.kind, name: appTerms.name };

/** The categories and tags of these apps, by name. An app without any is not in the answer. */
export async function appTermsOf(db: Db, slugs: readonly string[]): Promise<Map<string, AppTerm[]>> {
  const found = new Map<string, AppTerm[]>();
  if (slugs.length === 0) return found;
  const rows = await db
    .select({ ...columns, appSlug: appTerms.appSlug })
    .from(appTerms)
    .where(inArray(appTerms.appSlug, [...slugs]))
    .orderBy(asc(appTerms.kind), asc(sql`lower(${appTerms.name})`));
  for (const { appSlug, ...term } of rows) found.set(appSlug, [...(found.get(appSlug) ?? []), term]);
  return found;
}

/** How many posts of this website have each category, or each tag, exactly as it is written. Deleted ones do not count. */
export async function postsPerTerm(db: Db, slug: string, kind: TermKind): Promise<Map<string, number>> {
  const word = (table: typeof posts | typeof postSites) =>
    kind === "category" ? sql<string | null>`${table.category}` : sql<string | null>`unnest(${table.tags})`;
  const [main, other] = await Promise.all([
    db
      .select({ word: word(posts).as("word"), id: posts.id })
      .from(posts)
      .where(and(eq(posts.appSlug, slug), isNull(posts.deletedAt))),
    db
      .select({ word: word(postSites).as("word"), id: posts.id })
      .from(postSites)
      .innerJoin(posts, eq(posts.id, postSites.postId))
      .where(and(eq(postSites.appSlug, slug), ne(posts.appSlug, slug), isNull(posts.deletedAt))),
  ]);
  const found = new Map<string, Set<string>>();
  for (const { word: name, id } of [...main, ...other])
    if (name) found.set(name, (found.get(name) ?? new Set()).add(id));
  return new Map([...found].map(([name, ids]) => [name, ids.size]));
}

/** A post keeps its tags in one line with commas between them, so a name cannot hold one. */
function readName(kind: TermKind, input: unknown): { ok: true; name: string } | Refused {
  const name = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  const refuse = (message: string): Refused => ({ ok: false, status: 422, code: "name", message });
  if (!name) return refuse(`Write the name of the ${kind}.`);
  if (name.length > FIELD_LIMITS.tag)
    return refuse(`The name is ${name.length} characters. At most ${FIELD_LIMITS.tag}.`);
  if (name.includes(",")) return refuse(`A name cannot contain a comma. Add each ${kind} by itself.`);
  return { ok: true, name };
}

/** Holds the app until the end of the transaction, so its list changes one step at a time and the app stays. */
async function holdApp(tx: Tx, slug: string): Promise<boolean> {
  const [row] = await tx
    .select({ slug: apps.slug })
    .from(apps)
    .where(and(eq(apps.slug, slug), isNull(apps.removedAt)))
    .for("update");
  return !!row;
}

async function taken(
  tx: Tx,
  slug: string,
  kind: TermKind,
  name: string,
  except?: string,
): Promise<Refused | null> {
  const [row] = await tx
    .select({ name: appTerms.name })
    .from(appTerms)
    .where(
      and(
        eq(appTerms.appSlug, slug),
        eq(appTerms.kind, kind),
        sql`lower(${appTerms.name}) = lower(${name})`,
        except === undefined ? undefined : ne(appTerms.id, except),
      ),
    );
  return row
    ? { ok: false, status: 409, code: "taken", message: `There is already a ${kind} "${row.name}".` }
    : null;
}

async function findTerm(tx: Tx, slug: string, id: string): Promise<AppTerm | null> {
  if (!UUID.test(id)) return null;
  const [row] = await tx
    .select(columns)
    .from(appTerms)
    .where(and(eq(appTerms.id, id), eq(appTerms.appSlug, slug)));
  return row ?? null;
}

const note = (
  tx: Tx,
  actor: SwitchActor,
  slug: string,
  term: AppTerm,
  what: "added" | "renamed" | "removed",
  details?: Record<string, unknown>,
) =>
  record(tx, {
    action: `app.${term.kind}_${what}`,
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
    appSlug: slug,
    targetType: term.kind,
    targetId: term.id,
    targetLabel: term.name,
    details,
  });

/** Like the switches of an app, these run after the guard for "blog.categories" with this app. */
export async function addTerm(
  db: Db,
  actor: SwitchActor,
  slug: string,
  input: { kind?: unknown; name?: unknown },
): Promise<TermResult> {
  const kind = TERM_KINDS.find((k) => k === input.kind);
  if (!kind)
    return { ok: false, status: 422, code: "kind", message: "Say whether it is a category or a tag." };
  const read = readName(kind, input.name);
  if (!read.ok) return read;
  return db.transaction(async (tx) => {
    if (!(await holdApp(tx, slug))) return NO_APP;
    const refused = await taken(tx, slug, kind, read.name);
    if (refused) return refused;
    const [term] = await tx
      .insert(appTerms)
      .values({ appSlug: slug, kind, name: read.name })
      .returning(columns);
    await note(tx, actor, slug, term!, "added");
    return { ok: true, term: term! };
  });
}

export async function renameTerm(
  db: Db,
  actor: SwitchActor,
  slug: string,
  id: string,
  input: unknown,
): Promise<TermResult> {
  return db.transaction(async (tx) => {
    if (!(await holdApp(tx, slug))) return NO_APP;
    const before = await findTerm(tx, slug, id);
    if (!before) return NO_TERM;
    const read = readName(before.kind, input);
    if (!read.ok) return read;
    if (read.name === before.name) return { ok: true, term: before };
    const refused = await taken(tx, slug, before.kind, read.name, id);
    if (refused) return refused;
    await tx.update(appTerms).set({ name: read.name, updatedAt: new Date() }).where(eq(appTerms.id, id));
    const term = { ...before, name: read.name };
    await note(tx, actor, slug, term, "renamed", { from: before.name });
    return { ok: true, term };
  });
}

export async function removeTerm(db: Db, actor: SwitchActor, slug: string, id: string): Promise<TermResult> {
  return db.transaction(async (tx) => {
    if (!(await holdApp(tx, slug))) return NO_APP;
    const term = await findTerm(tx, slug, id);
    if (!term) return NO_TERM;
    await tx.delete(appTerms).where(eq(appTerms.id, id));
    await note(tx, actor, slug, term, "removed");
    return { ok: true, term };
  });
}
