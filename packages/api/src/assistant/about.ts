import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import type { ToolCaller } from "@studio/core/tools/guard";
import type { ChangeAbout, ChangeField } from "@studio/core/assistant/types";
import { formatInZone, fromLocalInput } from "@studio/core/blog/time";
import type { Operation, StudioDeps } from "../operation";
import type { CallError } from "../run";
import { pathParams } from "../schema";
import { spokenStudio, STUDIO_LABELS, STUDIO_TARGETS, STUDIO_YES_OR_NO } from "./about-studio";
import { newTableTarget, rowWords, TABLE_LABELS, tableName, tableTarget } from "./about-table";
import {
  deletedTaskTarget,
  newProjectTarget,
  newTaskTarget,
  projectTarget,
  TASK_LABELS,
  taskTarget,
} from "./about-task";
import {
  missing,
  nameIn,
  NOTHING,
  reader,
  short,
  shown,
  type Data,
  type FindTarget,
  type Found,
  type Reader,
  type Target,
} from "./about-target";

/**
 * What a change is about, in words for the person who decides. All of it is read from the Studio: the model gives only
 * the values that would be written, so a card cannot say something else than what would happen.
 */

export type AboutResult = { ok: true; about: ChangeAbout } | { ok: false; error: CallError };

export const LABELS: Record<string, string> = {
  ...STUDIO_LABELS,
  ...TABLE_LABELS,
  ...TASK_LABELS,
  accountId: "Account",
  accountIds: "Accounts",
  app: "App",
  answerTo: "Answer to",
  at: "Time",
  authorId: "Author",
  before: "In front of",
  blog: "Blog",
  body: "Text",
  canonicalUrl: "Original address",
  category: "Category",
  cover: "Cover image",
  coverAlt: "Cover image description",
  crop: "Crop",
  date: "Date",
  description: "Description",
  fileIds: "Files",
  firstComment: "First comment",
  focusKeyword: "Focus keyword",
  instructions: "Instructions",
  kind: "Kind",
  link: "Link",
  locked: "Locked",
  minorEdit: "Minor edit, the date stays",
  name: "Name",
  nextFreeSlot: "Time",
  note: "Note",
  parentId: "Inside",
  pinned: "Pinned",
  plannedFor: "Planned for",
  position: "Position",
  postingTimes: "Posting times",
  schemaMarkup: "Schema markup",
  seoTitle: "SEO title",
  settled: "Settled",
  share: "The team sees it",
  shortLinks: "Short links",
  showContents: "Table of contents",
  slug: "Address",
  social: "Social posting",
  tags: "Tags",
  template: "Template",
  text: "Text",
  title: "Title",
  topics: "Topics",
  version: "Version",
  versions: "Versions per network",
  websites: "Other websites",
  words: "On the words",
  writingSkillId: "Writing skill",
};
/** Said as "Yes" and "No"; the other switches are "On" and "Off". */
const YES_OR_NO = new Set(["locked", "minorEdit", "pinned", "settled", "share", ...STUDIO_YES_OR_NO]);
const labelOf = (field: string) => LABELS[field] ?? field;

const accountName = (a: Data) => `${a.name as string} (${NETWORK_NAMES[a.network as NetworkId]})`;
const docName = (doc: Data) => {
  const { table } = (doc.row ?? { table: doc.rowOf }) as Data;
  if (typeof table === "string")
    return `"${(doc.title as string) || "Row without a name"}" in ${tableName(table)}`;
  return (doc.title as string) || (doc.isTable ? tableName("") : "Doc without a title");
};
const appName = async (r: Reader, slug: unknown) =>
  slug === null
    ? "Every app"
    : slug === "company"
      ? "Every app"
      : nameIn(await r.apps(), "slug", slug, (a) => a.name as string);

async function fileName(r: Reader, id: unknown): Promise<string> {
  const file = await r.read("get_file", { id });
  return file.ok ? (file.data.fileName as string) : String(id);
}

/** A value of the input as a person reads it. IDs become names. */
async function spoken(
  r: Reader,
  studio: StudioDeps,
  field: string,
  value: unknown,
  input: Data,
): Promise<string> {
  if (field === "parentId" && value === null) return "The top of Docs";
  const said = await spokenStudio(r, field, value);
  if (said !== undefined) return said;
  if (value === undefined || value === null || value === "") return field === "app" ? "Every app" : "";
  if (field === "app") return appName(r, value);
  if (field === "accountId") return nameIn(await r.accounts(), "id", value, accountName);
  if (field === "writingSkillId") return nameIn(await r.skills(), "id", value, (s) => s.name as string);
  if (field === "parentId" || field === "before") {
    const doc = await r.read("get_doc", { id: value });
    return doc.ok ? docName(doc.data) : String(value);
  }
  if (field === "template") {
    const templates = await r.read("list_doc_templates", {});
    return templates.ok
      ? nameIn(templates.data.items as Data[], "id", value, (t) => t.title as string)
      : String(value);
  }
  if (field === "authorId") {
    const authors = await r.read("list_post_authors", { id: input.id });
    return authors.ok
      ? nameIn(authors.data.items as Data[], "id", value, (a) => a.name as string)
      : String(value);
  }
  if (field === "answerTo") {
    const comment = await r.comment(String(input.id), String(value));
    return comment ? short(comment.text as string) : String(value);
  }
  if (field === "nextFreeSlot") return "The next free posting time";
  if (field === "at" && typeof value === "string") {
    const at = fromLocalInput(value, studio.timeZone);
    return at
      ? `${formatInZone(at, studio.timeZone, "EEEE d MMMM yyyy, HH:mm")} (${studio.timeZone})`
      : value;
  }
  if (typeof value === "boolean") return YES_OR_NO.has(field) ? (value ? "Yes" : "No") : value ? "On" : "Off";
  if (Array.isArray(value)) {
    if (field === "accountIds")
      return value.length === 0
        ? ""
        : (
            await Promise.all(value.map(async (id) => nameIn(await r.accounts(), "id", id, accountName)))
          ).join(", ");
    if (field === "fileIds") return (await Promise.all(value.map((id) => fileName(r, id)))).join(", ");
    if (field === "websites")
      return (
        await Promise.all(
          (value as Data[]).map(async (site) => {
            const parts = [
              await appName(r, site.app),
              ...(site.slug ? [`address ${site.slug as string}`] : []),
              ...(site.category ? [`category ${site.category as string}`] : []),
              ...((site.tags as string[] | undefined)?.length
                ? [`tags ${(site.tags as string[]).join(", ")}`]
                : []),
              ...(site.date ? [`date ${site.date as string}`] : []),
            ];
            return parts.join(", ");
          }),
        )
      ).join("\n");
    return value.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(", ");
  }
  if (field === "versions")
    return Object.entries(value as Record<string, Data | undefined>)
      .flatMap(([network, own]) =>
        own
          ? Object.entries(own).map(
              ([part, text]) =>
                `${NETWORK_NAMES[network as NetworkId] ?? network}${part === "text" ? "" : `, ${part}`}: ${String(text)}`,
            )
          : [],
      )
      .join("\n");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

const docTarget: FindTarget = async (r, input, operation) => {
  const id = String(input.id);
  const doc = await r.read("get_doc", { id });
  if (!doc.ok) return { error: doc.error };
  const { data } = doc;
  const path = data.path as { id: string }[];
  const target: Target = {
    item: docName(data),
    link: `/docs/${id}`,
    before: { ...data, parentId: path.at(-1)?.id ?? null },
    revision: data.revision as string,
  };
  if (typeof input.commentId === "string") {
    const comment = await r.comment(id, input.commentId);
    if (!comment) return missing("That comment");
    return {
      ...target,
      item: `"${short(comment.text as string)}" in ${docName(data)}`,
      link: `/docs/${id}?comments=open`,
      before: comment,
    };
  }
  if (typeof input.versionId === "string") {
    const version = await r.read("read_doc_version", { id, versionId: input.versionId });
    if (!version.ok) return { error: version.error };
    const now = (data.row as Data | null)?.values as Data | undefined;
    const then = version.data.values as Data | null;
    return {
      ...target,
      also: [
        { label: LABELS.text!, ...shown(data.text as string, version.data.text as string) },
        ...(now && then ? [{ label: "In the table", ...shown(rowWords(now), rowWords(then)) }] : []),
      ],
    };
  }
  return seenAfter(r, input, operation, target, data);
};

const TEAM = "Everybody who works with docs";
const ONLY_YOU = "Only you";
/** What happens to the docs inside, when an operation takes them along. */
const INSIDE: Record<string, string> = {
  delete_doc: "deleted",
  move_doc: "moved",
  share_doc_with_team: "shared",
  keep_doc_for_me: "kept",
};

/** Who sees a doc after the change, and what comes along with it. The input says neither. */
async function seenAfter(
  r: Reader,
  input: Data,
  operation: Operation,
  target: Target,
  doc: Data,
): Promise<Target | { error: CallError }> {
  const { name } = operation;
  const also: ChangeField[] = [];
  const mine = doc.onlyMe === true;
  if (name === "keep_doc_template" && mine)
    also.push({ label: "Who can read the template", before: null, after: TEAM });
  const all = name in INSIDE ? await r.docs() : [];
  const mineThen =
    name === "share_doc_with_team"
      ? false
      : name === "keep_doc_for_me"
        ? true
        : name === "move_doc" && typeof input.parentId === "string"
          ? all.find((d) => d.id === input.parentId)?.onlyMe === true
          : mine;
  if (mineThen !== mine)
    also.push({ label: "Who sees it", before: mine ? ONLY_YOU : TEAM, after: mineThen ? ONLY_YOU : TEAM });
  const shares = name === "keep_doc_template" ? mine : mine && !mineThen;
  if (shares && name !== "share_doc_with_team" && input.share !== true)
    return {
      error: {
        code: "will_be_shared",
        message: "Only this person sees the doc now, and the team would see its text then. Send share: true.",
        requestId: null,
      },
    };
  if (doc.isTable && name in INSIDE) {
    const table = await r.read("get_table", { id: input.id });
    const rows = table.ok ? (table.data.rows as number) : 0;
    if (rows > 0) also.push({ label: "Its rows", before: null, after: `${rows}, ${INSIDE[name]} with it` });
  }
  const inside = insideOf(all, String(input.id));
  if (inside > 0)
    also.push({ label: "Docs inside it", before: null, after: `${inside}, ${INSIDE[name]} with it` });
  return { ...target, also, said: ["share"] };
}

/** How many docs stand in this one, on every level. Those in the rows of a table stand in the table. */
function insideOf(all: Data[], id: string): number {
  const children = all.filter((d) => d.parentId === id || d.tableId === id);
  return children.reduce((sum, d) => sum + 1 + insideOf(all, d.id as string), 0);
}

const postTarget: FindTarget = async (r, input) => {
  const post = await r.read("get_post", { id: input.id });
  if (!post.ok) return { error: post.error };
  const { data } = post;
  return {
    item: (data.title as string) || "Post without a title",
    link: `/posts/${data.id as string}`,
    before: data,
    revision: data.revision as string,
  };
};

const socialTarget: FindTarget = async (r, input) => {
  const post = await r.read("read_social_post", { id: input.id });
  if (!post.ok) return { error: post.error };
  const { data } = post;
  return {
    item: short(data.text as string) || "Social post without a text",
    link: `/compose?post=${data.id as string}`,
    before: {
      ...data,
      accountIds: (data.accounts as Data[]).map((a) => a.id),
      fileIds: (data.files as Data[]).map((f) => f.id),
    },
    revision: data.revision as string,
  };
};

const appTarget: FindTarget = async (r, input) => {
  const app = (await r.apps()).find((a) => a.slug === input.slug);
  if (!app) return missing("That app");
  return { item: app.name as string, link: null, before: app, revision: null };
};
const termTarget: FindTarget = async (r, input, operation) => {
  const app = await appTarget(r, input, operation);
  if ("error" in app) return app;
  const terms = await r.read("list_app_terms", { slug: input.slug });
  if (!terms.ok) return { error: terms.error };
  const term = (terms.data.terms as Data[]).find((t) => t.id === input.id);
  if (!term) return missing("That category or tag");
  return {
    item: `${term.name as string} (${app.item})`,
    link: "/categories",
    before: term,
    revision: null,
  };
};

/** The item of each address, the longer address first. A deleted post cannot be read, so bringing it back names none. */
export const TARGETS: readonly [string, FindTarget][] = [
  ["/posts/{id}/undelete", async () => NOTHING],
  ["/posts/{id}", postTarget],
  ["/social-posts/{id}", socialTarget],
  ["/docs/{id}", docTarget],
  ["/tables/{id}", tableTarget],
  ["/tables", newTableTarget],
  ["/private-tables", newTableTarget],
  ["/projects/{projectId}/deleted-tasks/{id}", deletedTaskTarget],
  ["/projects/{projectId}/tasks", newTaskTarget],
  ["/projects/{id}", projectTarget],
  ["/projects", newProjectTarget],
  ["/tasks/{id}", taskTarget],
  [
    "/deleted-docs/{id}",
    async (r, input) => {
      const doc = (await r.all("list_deleted_docs", {}, "items")).find((d) => d.id === input.id);
      return doc
        ? { item: docName(doc), link: null, before: doc, revision: null }
        : missing("That deleted doc");
    },
  ],
  [
    "/doc-templates/{id}",
    async (r, input) => {
      const template = await r.read("get_doc_template", { id: input.id });
      return template.ok
        ? { item: template.data.title as string, link: "/docs", before: {}, revision: null }
        : { error: template.error };
    },
  ],
  [
    "/files/{id}",
    async (r, input) => {
      const file = await r.read("get_file", { id: input.id });
      if (!file.ok) return { error: file.error };
      return {
        item: file.data.fileName as string,
        link: "/files",
        before: file.data,
        revision: file.data.revision as string,
      };
    },
  ],
  [
    "/ideas/{id}",
    async (r, input) => {
      const idea = (await r.ideas()).find((i) => i.id === input.id);
      if (!idea) return missing("That idea");
      return {
        item: short(idea.text as string),
        link: "/plan",
        before: idea,
        revision: idea.revision as string,
      };
    },
  ],
  [
    "/writing-skills/{id}",
    async (r, input) => {
      const skill = (await r.skills()).find((s) => s.id === input.id);
      if (!skill) return missing("That writing skill");
      return {
        item: skill.name as string,
        link: "/plan/skills",
        before: skill,
        revision: skill.revision as string,
      };
    },
  ],
  [
    "/accounts/{id}",
    async (r, input) => {
      const account = (await r.accounts()).find((a) => a.id === input.id);
      if (!account) return missing("That account");
      return { item: accountName(account), link: "/accounts", before: account, revision: null };
    },
  ],
  ["/apps/{slug}/terms/{id}", termTarget],
  ["/apps/{slug}", appTarget],
  ...STUDIO_TARGETS,
];

const targetOf = async (r: Reader, operation: Operation, input: Data): Promise<Found> => {
  const { path } = operation.http;
  const find = TARGETS.find(([start]) => path === start || path.startsWith(`${start}/`))?.[1];
  return find ? find(r, input, operation) : NOTHING;
};

/** Once it is done there is no page to open. */
const GONE_AFTER = new Set(["delete_post", "delete_doc", "delete_social_draft", "delete_task"]);
/** They take one value of the item away and give another, though they are not a PUT or PATCH. */
const MOVES = new Set(["move_doc", "move_post_to_app"]);

const STALE: CallError = {
  code: "conflict",
  message: "This was changed since you read it, or the revision is not one from a read. Read it again first.",
  requestId: null,
};

/** What the card shows for a checked input, or why the change makes no sense and is not shown at all. */
export async function aboutChange(
  studio: StudioDeps,
  caller: ToolCaller,
  operation: Operation,
  input: Data,
): Promise<AboutResult> {
  const r = reader(studio, caller);
  const target = await targetOf(r, operation, input);
  if ("error" in target) return { ok: false, error: target.error };
  if (target.revision !== null && typeof input.revision === "string" && input.revision !== target.revision)
    return { ok: false, error: STALE };
  const left = new Set([...pathParams(operation), "revision", ...(target.said ?? [])]);
  // A draft from an idea comes as one object; its parts are what the person wants to read.
  const values = { ...input, ...((input.draft as Data | undefined) ?? {}) } as Data;
  const fields: ChangeField[] = [];
  const say = (field: string, value: unknown) => spoken(r, studio, field, value, input);
  for (const [field, value] of Object.entries(values)) {
    if (left.has(field) || field === "draft" || value === undefined) continue;
    const after = await say(field, value);
    const known = field in target.before && (operation.http.method !== "POST" || MOVES.has(operation.name));
    const before = known ? await say(field, target.before[field]) : null;
    if (before === after || (before === null && after === "")) continue;
    fields.push({ label: labelOf(field), ...shown(before, after) });
  }
  fields.push(...(target.also ?? []));
  return {
    ok: true,
    about: {
      title: operation.title,
      item: target.item,
      link: GONE_AFTER.has(operation.name) ? null : target.link,
      fields,
      public: operation.marks.public,
      destructive: operation.marks.destructive,
      access: operation.marks.access ?? false,
    },
  };
}

/** The page of what a change made, from its answer. Only an address of this Studio, as a path. */
export function linkIn(data: Data, appUrl: string): string | null {
  const link = data.link ?? data.studioUrl;
  if (typeof link !== "string") return null;
  try {
    const url = new URL(link);
    return url.origin === new URL(appUrl).origin ? `${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}
