import { DOC_LOCK_PERMISSION, mayWriteDocs } from "@studio/core/docs/access";
import { addDocText, bodyText, readDocText, writeDocText } from "@studio/core/docs/as-text";
import {
  addComment,
  deleteComment,
  listComments,
  openCommentCount,
  settleComment,
  type DocComment,
} from "@studio/core/docs/comments";
import {
  createDoc,
  deleteDoc,
  keepForMe,
  listDeletedDocs,
  listDocs,
  lockDoc,
  moveDoc,
  pinDoc,
  restoreDoc,
  searchDocs,
  type DocListItem,
  type NewDoc,
} from "@studio/core/docs/docs";
import { markdownToDoc, STUDIO_MARKDOWN } from "@studio/core/docs/markdown";
import { DOC_MESSAGES, POST_CHANGE_TEXT } from "@studio/core/docs/messages";
import { docPeople } from "@studio/core/docs/people";
import { DOC_LIMITS, unitsOf, wordsOf, type DocJson } from "@studio/core/docs/schema";
import {
  copyDoc,
  createFromTemplate,
  deleteTemplate,
  keepAsTemplate,
  listTemplates,
  templateBody,
} from "@studio/core/docs/templates";
import { rowById, valuesThen } from "@studio/core/docs/table/rows";
import { listVersions, readVersion, restoreVersion } from "@studio/core/docs/versions";
import { convertDocToBlog, docToPostChanges } from "@studio/github/blog/doc-blog";
import { z } from "zod";
import {
  CONFLICT_MESSAGE,
  createdKey,
  idField,
  iso,
  operation,
  OperationError,
  pageInput,
  pageOf,
  pageOutput,
  requireRevision,
  revisionField,
  revisionOf,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";
import { DOC_DATA, docOf, locked, message, onlyMe, opensAt, optionsOf, parent, title } from "./docs-shared";
import { studioUrl } from "./social";
import { appField } from "./studio";
import { valuesOut } from "./table-words";

const revision = z.string().describe("Send this with the next change.");
const wholeText = z.string().max(DOC_LIMITS.bytes / 4);
const SIGNS =
  "The text, in Markdown: headings, bold, links, lists, to-dos as - [ ], quotes and tables. The title is not part of it.";
/** What a doc has beyond Markdown is long to explain, so it stands in one place. */
const firstText = wholeText.describe(`${SIGNS} ${STUDIO_MARKDOWN}`);
const text = wholeText.describe(`${SIGNS} It has the same signs as in create_doc.`);
const templateId = z
  .string()
  .max(60)
  .describe("The template's ID, as list_doc_templates has it. Those of the Studio begin with studio:.");
const isTable = z
  .boolean()
  .describe("true: it is a table. get_table and list_table_rows read it by the same ID.");
const pinned = z.boolean().describe("true: the member pinned it to the top of their list.");
const changed = z.object({
  id: z.uuid().describe("The doc's ID."),
  revision,
  studioUrl: opensAt,
  message,
});
const about = { area: "docs", ...DOC_DATA } as const satisfies Partial<Operation>;

async function after(ctx: OperationContext, id: string, said: string) {
  const row = await docOf(ctx, id);
  return { id, revision: revisionOf(row), studioUrl: studioUrl(ctx, `/docs/${id}`), message: said };
}

/** A doc with a text or from a template. */
async function newDoc(
  ctx: OperationContext,
  input: { title: string; text?: string | undefined; template?: string | undefined },
  place: Pick<NewDoc, "parentId" | "privateToMe">,
): Promise<string> {
  const { title, text, template } = input;
  if (text !== undefined && template !== undefined)
    throw new OperationError(400, "invalid_input", "Send a text or a template, not both.", {
      problems: [{ field: "template", message: "Leave this out, or the text." }],
    });
  const start = { title, ...place };
  const { db } = ctx.studio;
  return unwrap(
    template
      ? await createFromTemplate(db, ctx.session, template, start, optionsOf(ctx))
      : await createDoc(
          db,
          ctx.session,
          { ...start, ...(text ? { body: markdownToDoc(text, { studio: true }) } : {}) },
          optionsOf(ctx),
        ),
  ).id;
}

/** For what asks for another permission: like on the page, the doc must be one the member may open. */
function requireDocs(ctx: OperationContext): void {
  if (!mayWriteDocs(ctx.session)) throw new OperationError(404, "not_found", DOC_MESSAGES.notFound);
}

const plain = (words: string) => words.replace(/\s+/g, " ").trim().toLowerCase();

/** The first block that has these words, however they are marked. */
function blockWith(body: DocJson, words: string): string {
  const units = unitsOf(body);
  // The words come from a text in Markdown, so they may carry its signs.
  for (const wanted of [plain(words), plain(wordsOf(markdownToDoc(words, { studio: true })))]) {
    const found = wanted ? units.find((u) => u.id && plain(u.words).includes(wanted)) : null;
    if (found) return found.id!;
  }
  throw new OperationError(404, "words_not_found", "No paragraph of the doc has these words.", {
    problems: [{ field: "words", message: "Read the doc and send words that stand in one paragraph." }],
  });
}

const saidOutput = {
  id: z.uuid().describe("The comment's ID."),
  text: z.string().describe("What it says."),
  by: z.string().nullable().describe("Who wrote it. null: somebody who left."),
  mine: z.boolean().describe("true: this member wrote it."),
  createdAt: time,
};
const said = (c: DocComment) => ({
  id: c.id,
  text: c.text,
  by: c.by,
  mine: c.mine,
  createdAt: iso(c.createdAt),
});
const commentOutput = z.object({
  id: z.uuid().describe("The doc's ID."),
  commentId: z.uuid().describe("The comment's ID."),
  message,
});

/**
 * Docs. A connected tool gets those of the team, the assistant also what its member keeps for themselves; that is
 * decided in one place, core/docs/access.ts.
 */
export const docsOperations: readonly Operation[] = [
  operation({
    ...about,
    name: "list_docs",
    title: "List docs",
    description:
      "The docs without their text, newest first. A doc can stand inside another one: parentId names it. A table is a doc too, and so is each of its rows: rows are only found with search, list_table_rows has them all. With search the best matches come first, at most 50 and without further pages. With inside they come in the order of the page.",
    scope: "read",
    http: { method: "GET", path: "/docs" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      search: z.string().max(100).optional().describe("Only docs with these words in the title or the text."),
      inside: z
        .union([z.literal("top"), z.uuid()])
        .optional()
        .describe("Only docs that stand directly in this one, by its ID, or at the top."),
      tables: z.boolean().optional().describe("true: only tables."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The doc's ID."),
            title: z.string().describe("Its title. Empty when it has none yet."),
            parentId: z.string().nullable().describe("The doc it stands in. null: at the top."),
            isTable,
            tableId: z
              .string()
              .nullable()
              .describe("The table it is a row of, or the one with the row it stands in. null: neither."),
            locked,
            onlyMe,
            pinned,
            excerpt: z.string().nullable().describe("With search: the words around the first place found."),
            updatedAt: time,
          }),
        )
        .describe("The docs of this page."),
      ...pageOutput,
    }),
    async run(ctx, { search, inside, tables, ...paging }) {
      const every = await listDocs(ctx.studio.db, ctx.session);
      const place = inside === "top" ? null : inside;
      const item = (
        doc: Omit<DocListItem, "rowId" | "createdAt" | "updatedBy">,
        tableId: string | null,
        excerpt: string | null,
      ) => ({
        id: doc.id,
        title: doc.title,
        parentId: doc.parentId,
        isTable: doc.table,
        tableId,
        locked: doc.locked,
        onlyMe: doc.privateToMe,
        pinned: doc.pinned,
        excerpt,
        updatedAt: iso(doc.updatedAt),
      });
      if (search?.trim()) {
        const byId = new Map(every.map((doc) => [doc.id, doc]));
        const found = await searchDocs(ctx.studio.db, ctx.session, search, Math.min(paging.limit, 50), {
          ...(tables ? { tables } : {}),
          ...(place === undefined ? {} : { inside: place }),
        });
        return {
          items: found.map(({ excerpt, ...doc }) => {
            const { rowId = null, parentId = null, pinned = false } = byId.get(doc.id) ?? {};
            return item({ ...doc, pinned }, doc.tableId ?? (rowId && parentId), excerpt);
          }),
          nextCursor: null,
        };
      }
      const all = every.filter(
        (d) => (place === undefined || (d.rowId ?? d.parentId) === place) && (!tables || d.table),
      );
      const places = new Map(all.map((doc, i) => [doc.id, String(i).padStart(8, "0")]));
      const page = inside
        ? pageOf(all, (doc) => places.get(doc.id)!, paging, "oldest")
        : pageOf(all, createdKey, paging);
      return {
        items: page.items.map((doc) =>
          item({ ...doc, parentId: doc.rowId ?? doc.parentId }, doc.rowId && doc.parentId, null),
        ),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    ...about,
    name: "get_doc",
    title: "Read a doc",
    description:
      "One doc with its whole text in Markdown. For a row of a table row has its values too. Links to /docs/ID, /posts/ID and /compose?post=ID lead to other docs and posts of the Studio, which you can read by their ID. A picture is a file: get_file has more about it.",
    scope: "read",
    http: { method: "GET", path: "/docs/{id}" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: z.object({
      id: z.uuid().describe("The doc's ID."),
      title: z.string().describe("Its title. Empty when it has none yet."),
      text: z.string().describe("The text, in Markdown."),
      path: z
        .array(z.object({ id: z.uuid().describe("The doc's ID."), title: z.string().describe("Its title.") }))
        .describe("The docs it stands in, from the top."),
      isTable,
      row: z
        .object({
          tableId: z.uuid().describe("The table's ID."),
          table: z.string().describe("The table's name."),
          values: z
            .record(z.string(), z.unknown())
            .describe("By the name of the column. Empty cells are left out."),
        })
        .nullable()
        .describe("What it has in its table. null: it is not a row. change_table_rows changes it."),
      locked,
      onlyMe,
      pinned,
      openComments: z.number().describe("How many comments wait to be settled. list_doc_comments has them."),
      updatedBy: z.string().nullable().describe("Who changed it last."),
      createdAt: time,
      updatedAt: time,
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
      revision,
    }),
    async run(ctx, { id }) {
      const found = await readDocText(ctx.studio.db, ctx.session, id);
      if (!found) throw new OperationError(404, "not_found", DOC_MESSAGES.notFound);
      const { doc } = found;
      const inTable = doc.tableId ? await rowById(ctx.studio.db, ctx.session, id) : null;
      return {
        id,
        title: doc.title,
        text: found.text,
        path: doc.path,
        isTable: doc.table,
        row: inTable && {
          tableId: inTable.table.doc.id,
          table: inTable.table.doc.title,
          values: valuesOut(inTable.table.columns, inTable.row, inTable.names),
        },
        locked: doc.lockedBy !== null,
        onlyMe: doc.privateToMe,
        pinned: doc.pinned,
        openComments: await openCommentCount(ctx.studio.db, ctx.session, id),
        updatedBy: doc.updatedBy,
        createdAt: iso(doc.createdAt),
        updatedAt: iso(doc.updatedAt),
        studioUrl: studioUrl(ctx, `/docs/${id}`),
        revision: revisionOf(doc),
      };
    },
  }),

  operation({
    ...about,
    name: "create_doc",
    title: "Write a new doc",
    description:
      "Adds a doc that everybody who works with docs can open, at the top or inside another doc. It starts with your text, from a template or empty.",
    scope: "write",
    http: { method: "POST", path: "/docs" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      title: title.min(1),
      text: firstText.optional(),
      template: templateId.optional().describe("A template to start from instead of a text."),
      parentId: parent.optional(),
    }),
    output: changed,
    async run(ctx, input) {
      const { parentId = null } = input;
      const id = await newDoc(ctx, input, { parentId });
      return after(ctx, id, "The doc is in Docs, and the team can open it.");
    },
  }),

  operation({
    ...about,
    name: "update_doc",
    title: "Change a doc",
    description:
      "Gives a doc another title, another text or both. The text replaces the whole one, so read it first and send all of it back with your change. Paragraphs you leave as they are keep their comments, and the text from before stays as a version. To only add something use add_to_doc.",
    scope: "write",
    http: { method: "PATCH", path: "/docs/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({
      id: idField("the doc"),
      revision: revisionField,
      title: title.min(1).optional(),
      text: text.optional(),
    }),
    output: changed,
    async run(ctx, input) {
      const row = await docOf(ctx, input.id);
      requireRevision(row, input.revision);
      const done = await writeDocText(
        ctx.studio.db,
        ctx.session,
        input.id,
        {
          version: row.version,
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.text === undefined ? {} : { text: input.text }),
        },
        optionsOf(ctx),
      );
      if (!done.ok && done.code === "behind") throw new OperationError(409, "conflict", CONFLICT_MESSAGE);
      unwrap(done);
      return after(ctx, input.id, "Doc changed.");
    },
  }),

  operation({
    ...about,
    name: "add_to_doc",
    title: "Add to a doc",
    description:
      "Puts text at the end of a doc and leaves the rest as it is. It works while people are writing in the doc.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/add" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc"), text: text.min(1) }),
    output: changed,
    async run(ctx, { id, text: added }) {
      unwrap(await addDocText(ctx.studio.db, ctx.session, id, added, optionsOf(ctx)));
      return after(ctx, id, "Added at the end of the doc.");
    },
  }),

  operation({
    ...about,
    only: "assistant",
    name: "create_private_doc",
    title: "Write a doc only for yourself",
    description:
      "Adds a doc at the top that only this person can open. share_doc_with_team gives it to the team later.",
    scope: "write",
    http: { method: "POST", path: "/private-docs" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      title: title.min(1),
      text: text.optional(),
      template: templateId.optional().describe("A template to start from instead of a text."),
    }),
    output: changed,
    run: async (ctx, input) =>
      after(ctx, await newDoc(ctx, input, { privateToMe: true }), "The doc is in Docs, and only you see it."),
  }),

  operation({
    ...about,
    only: "assistant",
    name: "keep_doc_for_me",
    title: "Keep a doc only for yourself",
    description:
      "Takes a doc with everything inside it out of the team's docs, so that only this person can open it. It then stands at the top. Refused when others wrote a part of it.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/keep-for-me" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: changed,
    async run(ctx, { id }) {
      unwrap(await keepForMe(ctx.studio.db, ctx.session, id, true, optionsOf(ctx)));
      return after(ctx, id, "Only you see this doc now.");
    },
  }),

  operation({
    ...about,
    only: "assistant",
    name: "share_doc_with_team",
    title: "Share a doc with the team",
    description:
      "Gives a doc that only this person sees, with everything inside it, to everybody who works with docs. It then stands at the top.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/share" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: changed,
    async run(ctx, { id }) {
      unwrap(await keepForMe(ctx.studio.db, ctx.session, id, false, optionsOf(ctx)));
      return after(ctx, id, "The team sees this doc now.");
    },
  }),

  operation({
    ...about,
    name: "move_doc",
    title: "Move a doc",
    description:
      "Puts a doc, with everything inside it, into another doc or to the top, and in front of one of the docs there or at the end.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/move" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the doc"),
      parentId: parent,
      before: idField("the doc it goes in front of")
        .optional()
        .describe("The ID of the doc it goes in front of. At the end without it."),
      share: z
        .boolean()
        .optional()
        .describe("true when a doc that only the member sees goes into one of the team, which then sees it."),
    }),
    output: changed,
    async run(ctx, { id, ...to }) {
      unwrap(await moveDoc(ctx.studio.db, ctx.session, id, to, optionsOf(ctx)));
      return after(ctx, id, "Doc moved.");
    },
  }),

  operation({
    ...about,
    name: "duplicate_doc",
    title: "Duplicate a doc",
    description:
      "Makes a second doc with the same text right after the first. Docs inside it are not copied. Of a table the columns and views are copied, without the rows, and of a row its values too.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/duplicate" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: changed,
    async run(ctx, { id }) {
      const copy = unwrap(await copyDoc(ctx.studio.db, ctx.session, id, optionsOf(ctx)));
      return after(ctx, copy.id, "The copy stands right after the doc.");
    },
  }),

  operation({
    ...about,
    name: "pin_doc",
    title: "Pin a doc",
    description: "Pins a doc to the top of this member's own list of docs, or takes it from there.",
    scope: "write",
    http: { method: "PUT", path: "/docs/{id}/pin" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the doc"),
      pinned: z.boolean().describe("false: takes it from there."),
    }),
    output: changed,
    async run(ctx, { id, pinned: on }) {
      unwrap(await pinDoc(ctx.studio.db, ctx.session, id, on));
      return after(ctx, id, on ? "Pinned to the top of your docs." : "Not pinned any more.");
    },
  }),

  operation({
    ...about,
    name: "lock_doc",
    title: "Lock or unlock a doc",
    description: "Locks a doc so that nobody can change its text, or opens it again. Comments still work.",
    scope: "write",
    permissions: [DOC_LOCK_PERMISSION],
    http: { method: "PUT", path: "/docs/{id}/lock" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc"), locked: z.boolean().describe("false: opens it again.") }),
    output: changed,
    async run(ctx, { id, locked: on }) {
      requireDocs(ctx);
      unwrap(await lockDoc(ctx.studio.db, ctx.session, id, on, optionsOf(ctx)));
      return after(ctx, id, on ? "Locked. Nobody can change it." : "Unlocked.");
    },
  }),

  operation({
    ...about,
    name: "delete_doc",
    title: "Delete a doc",
    description:
      "Deletes a doc with everything inside it: a table with its rows, or a row of a table. undelete_doc brings it back for 30 days. Refused while it or a doc inside it is locked.",
    scope: "write",
    http: { method: "DELETE", path: "/docs/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: z.object({
      id: z.uuid().describe("The doc's ID."),
      inside: z.number().describe("How many docs and rows inside it went too."),
      message,
    }),
    async run(ctx, { id }) {
      const { inside } = unwrap(await deleteDoc(ctx.studio.db, ctx.session, id, optionsOf(ctx)));
      return { id, inside, message: "Deleted. It can be brought back for 30 days." };
    },
  }),

  operation({
    ...about,
    name: "list_deleted_docs",
    title: "List deleted docs",
    description:
      "The docs that were deleted in the last 30 days and can be brought back, the last deleted first.",
    scope: "read",
    http: { method: "GET", path: "/deleted-docs" },
    marks: { destructive: false, public: false },
    input: z.strictObject(pageInput),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The doc's ID."),
            title: z.string().describe("Its title. Empty when it had none."),
            inside: z.number().describe("How many docs and rows went with it and come back with it."),
            rowOf: z.string().nullable().describe("The name of the table it was a row of."),
            deletedAt: time,
          }),
        )
        .describe("The docs of this page."),
      ...pageOutput,
    }),
    async run(ctx, paging) {
      const page = pageOf(
        await listDeletedDocs(ctx.studio.db, ctx.session),
        (d) => createdKey({ createdAt: d.deletedAt, id: d.id }),
        paging,
      );
      return {
        items: page.items.map((d) => ({
          id: d.id,
          title: d.title,
          inside: d.inside,
          rowOf: d.rowOf,
          deletedAt: iso(d.deletedAt),
        })),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    ...about,
    name: "undelete_doc",
    title: "Bring back a deleted doc",
    description:
      "Brings a deleted doc back with everything that was inside it, where it stood, or at the top when that place is gone.",
    scope: "write",
    http: { method: "POST", path: "/deleted-docs/{id}/undelete" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: changed,
    async run(ctx, { id }) {
      const { atTop } = unwrap(await restoreDoc(ctx.studio.db, ctx.session, id, optionsOf(ctx)));
      return after(
        ctx,
        id,
        atTop ? "The doc is back. The doc it was in is gone, so it stands at the top." : "The doc is back.",
      );
    },
  }),

  operation({
    ...about,
    name: "list_doc_comments",
    title: "List the comments on a doc",
    description: "The comments on a doc with their answers, oldest first, also the settled ones.",
    scope: "read",
    http: { method: "GET", path: "/docs/{id}/comments" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc"), ...pageInput }),
    output: z.object({
      items: z
        .array(
          z.object({
            ...saidOutput,
            onWords: z
              .string()
              .nullable()
              .describe("The words of the doc it is about, as they were then. null: the whole doc."),
            settled: z.boolean().describe("true: done, and folded away on the page."),
            settledBy: z.string().nullable().describe("Who settled it."),
            answers: z.array(z.object(saidOutput)).describe("The answers to it, oldest first."),
          }),
        )
        .describe("The comments of this page."),
      ...pageOutput,
    }),
    async run(ctx, { id, ...paging }) {
      const all = await listComments(ctx.studio.db, ctx.session, id);
      if (!all) throw new OperationError(404, "not_found", DOC_MESSAGES.notFound);
      const page = pageOf(
        all.filter((c) => c.parentId === null),
        createdKey,
        paging,
        "oldest",
      );
      return {
        items: page.items.map((comment) => ({
          ...said(comment),
          onWords: comment.quote || null,
          settled: comment.settled,
          settledBy: comment.settledBy,
          answers: all.filter((c) => c.parentId === comment.id).map(said),
        })),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    ...about,
    name: "comment_on_doc",
    title: "Comment on a doc",
    description:
      "Writes a comment on a paragraph of a doc, on the whole doc, or as an answer to a comment. The people concerned are told. It works on a locked doc too.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/comments" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the doc"),
      text: z.string().min(1).max(4_000).describe("The comment, as plain text."),
      words: z
        .string()
        .max(500)
        .optional()
        .describe(
          "Some words of the paragraph it is about, as they stand in the doc. Without them it is about the whole doc.",
        ),
      answerTo: idField("the comment it answers").optional().describe("The ID of the comment it answers."),
    }),
    output: commentOutput,
    async run(ctx, { id, text: comment, words, answerTo }) {
      const row = await docOf(ctx, id);
      const made = unwrap(
        await addComment(
          ctx.studio.db,
          ctx.session,
          id,
          {
            text: comment,
            blockId: words && !answerTo ? blockWith(row.body as DocJson, words) : null,
            parentId: answerTo ?? null,
          },
          optionsOf(ctx),
        ),
      );
      return { id, commentId: made.id, message: answerTo ? "Answer written." : "Comment written." };
    },
  }),

  operation({
    ...about,
    name: "settle_doc_comment",
    title: "Settle a comment on a doc",
    description: "Marks a comment with its answers as done, or opens it again. It stays readable either way.",
    scope: "write",
    http: { method: "PATCH", path: "/docs/{id}/comments/{commentId}" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the doc"),
      commentId: idField("the comment, not of an answer"),
      settled: z.boolean().describe("false: opens it again."),
    }),
    output: commentOutput,
    async run(ctx, { id, commentId, settled }) {
      unwrap(await settleComment(ctx.studio.db, ctx.session, id, commentId, settled, optionsOf(ctx)));
      return { id, commentId, message: settled ? "Comment settled." : "Comment open again." };
    },
  }),

  operation({
    ...about,
    name: "delete_doc_comment",
    title: "Delete a comment on a doc",
    description: "Deletes a comment this member wrote, while nobody has answered it.",
    scope: "write",
    http: { method: "DELETE", path: "/docs/{id}/comments/{commentId}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the doc"), commentId: idField("the comment") }),
    output: commentOutput,
    async run(ctx, { id, commentId }) {
      unwrap(await deleteComment(ctx.studio.db, ctx.session, id, commentId));
      return { id, commentId, message: "Comment deleted." };
    },
  }),

  operation({
    ...about,
    name: "list_doc_versions",
    title: "List the versions of a doc",
    description: "The kept versions of a doc without their text, newest first, at most 50.",
    scope: "read",
    http: { method: "GET", path: "/docs/{id}/versions" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc") }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The version's ID."),
            title: z.string().describe("The doc's title at that time."),
            by: z.string().nullable().describe("Who changed the text last before it was kept."),
            createdAt: time,
          }),
        )
        .describe("The versions."),
    }),
    async run(ctx, { id }) {
      const versions = await listVersions(ctx.studio.db, ctx.session, id);
      if (!versions) throw new OperationError(404, "not_found", DOC_MESSAGES.notFound);
      return {
        items: versions.map((v) => ({ id: v.id, title: v.title, by: v.by, createdAt: iso(v.createdAt) })),
      };
    },
  }),

  operation({
    ...about,
    name: "read_doc_version",
    title: "Read a version of a doc",
    description: "The text a doc had at a time, in Markdown, and the values it had as a row of a table.",
    scope: "read",
    http: { method: "GET", path: "/docs/{id}/versions/{versionId}" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc"), versionId: idField("the version") }),
    output: z.object({
      id: z.uuid().describe("The version's ID."),
      title: z.string().describe("The doc's title at that time."),
      text: z.string().describe("The text, in Markdown."),
      values: z
        .record(z.string(), z.unknown())
        .nullable()
        .describe(
          "Of a row of a table: its values by the name of the column. Links to other rows are not kept.",
        ),
      createdAt: time,
    }),
    async run(ctx, { id, versionId }) {
      const version = await readVersion(ctx.studio.db, ctx.session, id, versionId);
      if (!version) throw new OperationError(404, "version_gone", DOC_MESSAGES.versionGone);
      const then = await valuesThen(ctx.studio.db, ctx.session, version);
      return {
        id: version.id,
        title: version.title,
        text: await bodyText(ctx.studio.db, ctx.session, version.body),
        values: then && valuesOut(then.columns, then, then.names),
        createdAt: iso(version.createdAt),
      };
    },
  }),

  operation({
    ...about,
    name: "restore_doc_version",
    title: "Bring back a version of a doc",
    description:
      "Puts the text of a version back into the doc, and the values of a row back into its table. What was there before stays as a version.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/versions/{versionId}/restore" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the doc"), versionId: idField("the version") }),
    output: changed,
    async run(ctx, { id, versionId }) {
      unwrap(await restoreVersion(ctx.studio.db, ctx.session, id, versionId, optionsOf(ctx)));
      return after(ctx, id, "The doc has the text of that version again.");
    },
  }),

  operation({
    ...about,
    name: "list_doc_templates",
    title: "List templates for docs",
    description: "The templates a doc can start from: those of the Studio and those the team kept.",
    scope: "read",
    http: { method: "GET", path: "/doc-templates" },
    marks: { destructive: false, public: false },
    input: z.strictObject({}),
    output: z.object({
      items: z
        .array(
          z.object({
            id: templateId,
            title: z.string().describe("Its name."),
            about: z.string().describe("What it is for, or who kept it."),
            own: z.boolean().describe("true: the team kept it and can delete it."),
          }),
        )
        .describe("The templates."),
    }),
    run: async (ctx) => ({ items: await listTemplates(ctx.studio.db) }),
  }),

  operation({
    ...about,
    name: "get_doc_template",
    title: "Read a template for docs",
    description: "The text of a template, in Markdown.",
    scope: "read",
    http: { method: "GET", path: "/doc-templates/{id}" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: templateId }),
    output: z.object({
      title: z.string().describe("Its name."),
      text: z.string().describe("Its text, in Markdown."),
    }),
    async run(ctx, { id }) {
      const template = await templateBody(ctx.studio.db, id);
      if (!template) throw new OperationError(404, "template_gone", DOC_MESSAGES.templateGone);
      return { title: template.title, text: await bodyText(ctx.studio.db, ctx.session, template.body) };
    },
  }),

  operation({
    ...about,
    name: "keep_doc_template",
    title: "Keep a doc as a template",
    description:
      "Keeps the text of a doc as a template for the team. A template with the same name is replaced; docs made from it stay as they are.",
    scope: "write",
    http: { method: "POST", path: "/docs/{id}/template" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the doc"),
      name: title.min(1).describe("The template's name."),
      share: z
        .boolean()
        .optional()
        .describe(
          "true when only the member sees the doc. Everybody who works with docs can read the template.",
        ),
    }),
    output: z.object({
      templateId: z.string().describe("The template's ID."),
      replaced: z.boolean().describe("true: a template with this name was there and has this text now."),
      message,
    }),
    async run(ctx, { id, name, share }) {
      const kept = unwrap(await keepAsTemplate(ctx.studio.db, ctx.session, id, name, share, optionsOf(ctx)));
      return {
        templateId: kept.id,
        replaced: kept.replaced,
        message: kept.replaced ? "Template replaced." : "Template kept.",
      };
    },
  }),

  operation({
    ...about,
    name: "delete_doc_template",
    title: "Delete a template for docs",
    description:
      "Deletes a template that the team kept. Docs made from it stay as they are. Those of the Studio cannot be deleted.",
    scope: "write",
    http: { method: "DELETE", path: "/doc-templates/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: templateId }),
    output: z.object({ templateId: z.string().describe("The template's ID."), message }),
    async run(ctx, { id }) {
      unwrap(await deleteTemplate(ctx.studio.db, ctx.session, id, optionsOf(ctx)));
      return { templateId: id, message: "Template deleted." };
    },
  }),

  operation({
    ...about,
    name: "list_doc_people",
    title: "List the people a doc can mention",
    description:
      "The active members with the IDs that a mention needs. A mention of somebody who does not work with docs is only a name.",
    scope: "read",
    http: { method: "GET", path: "/doc-people" },
    marks: { destructive: false, public: false },
    input: z.strictObject({}),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The member's ID."),
            name: z.string().describe("The member's name."),
            reached: z.boolean().describe("true: a mention tells them."),
          }),
        )
        .describe("The members."),
    }),
    run: async (ctx) => ({ items: await docPeople(ctx.studio.db) }),
  }),

  operation({
    ...about,
    name: "doc_to_blog_draft",
    title: "Make a blog draft from a doc",
    description:
      "Makes a hidden blog post with the title and the text of a doc. The doc stays, and shows the post at its end. What a post cannot hold becomes something simpler, and the answer says what.",
    scope: "write",
    permissions: ["blog.write"],
    http: { method: "POST", path: "/docs/{id}/to-post" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the doc"), app: appField }),
    output: z.object({
      postId: z.uuid().describe("The blog post's ID."),
      changed: z.array(z.string()).describe("What is different in the post, in words for people."),
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
      message,
    }),
    async run(ctx, { id, app }) {
      requireDocs(ctx);
      const { db, timeZone } = ctx.studio;
      const { changed: differs } = unwrap(await docToPostChanges(db, ctx.session, id, app));
      const made = unwrap(await convertDocToBlog({ db, timeZone }, ctx.session, ctx.actor, id, { app }));
      return {
        postId: made.id,
        changed: differs.map((what) => POST_CHANGE_TEXT[what]),
        studioUrl: studioUrl(ctx, `/posts/${made.id}`),
        message: "Saved as a hidden blog post. It is not on the site.",
      };
    },
  }),
];
