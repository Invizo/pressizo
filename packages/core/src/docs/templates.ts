import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { docs, docTemplates, members } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { record } from "../activity/record";
import {
  createDoc,
  derived,
  isDocId,
  listDocs,
  readableDoc,
  type DocRow,
  type NewDoc,
  type SaveOptions,
} from "./docs";
import { DOC_MESSAGES, docNotFound, fail, type DocFailure } from "./messages";
import { DOC_LIMITS, type DocBlock, type DocJson } from "./schema";
import { newColumnId } from "./table/columns";
import { addRows, valuesOf } from "./table/rows";
import { createTable, readTable } from "./table/tables";
import { heldView } from "./table/views";
import { STUDIO_TEMPLATES } from "./templates-text";

export type TemplateItem = {
  /** "studio:brief" for those the Studio brings. */
  id: string;
  title: string;
  about: string;
  own: boolean;
};

export async function listTemplates(db: Db): Promise<TemplateItem[]> {
  const rows = await db
    .select({
      id: docTemplates.id,
      title: docTemplates.title,
      by: sql<string | null>`coalesce(nullif(${members.name}, ''), ${members.email})`,
    })
    .from(docTemplates)
    .leftJoin(members, eq(members.id, docTemplates.createdBy))
    .orderBy(asc(sql`lower(${docTemplates.title})`), asc(docTemplates.id));
  return [
    ...STUDIO_TEMPLATES.map((t) => ({ id: `studio:${t.key}`, title: t.title, about: t.about, own: false })),
    ...rows.map((r) => ({
      id: r.id,
      title: r.title,
      about: r.by ? `Kept by ${r.by}` : "Kept by the team",
      own: true,
    })),
  ];
}

/** The title and the text of a template. A doc that is still empty is filled with it in the browser. */
export async function templateBody(db: Db, id: string): Promise<{ title: string; body: DocJson } | null> {
  if (id.startsWith("studio:")) {
    const found = STUDIO_TEMPLATES.find((t) => t.key === id.slice("studio:".length));
    return found ? { title: found.title, body: found.body() } : null;
  }
  if (!isDocId(id)) return null;
  const [row] = await db.select().from(docTemplates).where(eq(docTemplates.id, id));
  return row ? { title: row.title, body: row.body as DocJson } : null;
}

/** A new doc that starts as a copy of a template. */
export async function createFromTemplate(
  db: Db,
  session: GuardSession,
  templateId: string,
  input: Omit<NewDoc, "body">,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | DocFailure> {
  const template = await templateBody(db, templateId);
  if (!template) return fail(404, "template_gone", DOC_MESSAGES.templateGone);
  return createDoc(db, session, { ...input, title: input.title ?? "", body: template.body }, options);
}

const nothingDone = (node: DocBlock): DocBlock => ({
  ...node,
  ...(node.type === "taskItem" ? { attrs: { ...node.attrs, checked: false } } : {}),
  ...(node.content ? { content: node.content.map(nothingDone) } : {}),
});

/**
 * A second doc with the same text, right after the first. What is inside a doc is not copied: of a table there are
 * the same columns and views without rows, and of a row its values.
 */
export async function copyDoc(
  db: Db,
  session: GuardSession,
  id: string,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | DocFailure> {
  const row = await readableDoc(db, session, id);
  if (!row) return docNotFound();
  if (row.tableId) return copyRow(db, session, row, options);
  const table = await readTable(db, session, id);
  const siblings = (await listDocs(db, session)).filter((d) => d.parentId === row.parentId);
  const next = siblings[siblings.findIndex((d) => d.id === id) + 1];
  const copy = {
    title: copyTitle(row.title),
    parentId: row.parentId,
    privateToMe: row.privateTo !== null,
    body: withoutIds(row.body as DocJson),
    before: next?.id,
  };
  if (!table) return createDoc(db, session, copy, options);
  // A column with rows of another table belongs to both, and the copy is not linked to anything.
  const columns = table.columns.filter((c) => c.kind !== "rows");
  const views = table.views.map((v) => heldView({ ...v, id: newColumnId() }, columns));
  return createTable(db, session, { ...copy, columns, views }, options);
}

const copyTitle = (title: string) => `${title || "Untitled"} (copy)`;

async function copyRow(
  db: Db,
  session: GuardSession,
  row: DocRow,
  options: SaveOptions,
): Promise<{ ok: true; id: string } | DocFailure> {
  const table = await readTable(db, session, row.tableId!);
  if (!table) return docNotFound();
  const copy = { title: copyTitle(row.title), values: valuesOf(table.columns, row.values) };
  const made = await addRows(db, session, row.tableId!, [copy], { today: "" }, options);
  if (!made.ok) return made;
  const body = withoutIds(row.body as DocJson) as DocJson;
  await db
    .update(docs)
    .set({ body, ...derived(body) })
    .where(eq(docs.id, made.ids[0]!));
  return { ok: true, id: made.ids[0]! };
}

function withoutIds(node: DocBlock): DocBlock {
  const { attrs, content } = node;
  const { id: _, ...kept } = attrs ?? {};
  return {
    ...node,
    ...(attrs && node.type !== "mention" ? { attrs: kept } : {}),
    ...(content ? { content: content.map(withoutIds) } : {}),
  };
}

/**
 * Keeps a doc as a template for the team. One with the same name is replaced; docs made from it stay as they are.
 * `share`: the member knows that everybody can read the text of their private doc then.
 */
export async function keepAsTemplate(
  db: Db,
  session: GuardSession,
  docId: string,
  title: string,
  share = false,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string; replaced: boolean } | DocFailure> {
  const row = await readableDoc(db, session, docId);
  if (!row) return docNotFound();
  if (await readTable(db, session, docId)) return fail(409, "is_table", DOC_MESSAGES.templateTable);
  if (row.privateTo && !share) return fail(409, "will_be_shared", DOC_MESSAGES.templateShared);
  const name = title.trim().replace(/\s+/g, " ").slice(0, DOC_LIMITS.title);
  if (!name) return fail(400, "name_needed", DOC_MESSAGES.templateName);
  const body = nothingDone(withoutIds(row.body as DocJson));
  return db.transaction(async (tx) => {
    const [same] = await tx
      .select({ id: docTemplates.id })
      .from(docTemplates)
      .where(sql`lower(${docTemplates.title}) = lower(${name})`)
      .for("update");
    const now = options.now ?? new Date();
    const [saved] = same
      ? await tx
          .update(docTemplates)
          .set({ title: name, body, createdBy: session.member.id, updatedAt: now })
          .where(eq(docTemplates.id, same.id))
          .returning({ id: docTemplates.id })
      : await tx
          .insert(docTemplates)
          .values({ title: name, body, createdBy: session.member.id })
          .returning({ id: docTemplates.id });
    await log(tx, session, "doc.template_saved", saved!.id, name, options);
    return { ok: true as const, id: saved!.id, replaced: Boolean(same) };
  });
}

const log = (
  db: Pick<Db, "insert">,
  session: GuardSession,
  action: string,
  id: string,
  title: string,
  options: SaveOptions,
) =>
  record(db, {
    action,
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    targetType: "doc_template",
    targetId: id,
    targetLabel: title,
  });

export async function deleteTemplate(
  db: Db,
  session: GuardSession,
  id: string,
  options: SaveOptions = {},
): Promise<{ ok: true } | DocFailure> {
  const [gone] = isDocId(id)
    ? await db.delete(docTemplates).where(eq(docTemplates.id, id)).returning({ title: docTemplates.title })
    : [];
  if (!gone) return fail(404, "template_gone", DOC_MESSAGES.templateGone);
  await log(db, session, "doc.template_deleted", id, gone.title, options);
  return { ok: true };
}
