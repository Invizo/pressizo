import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import type { ToolCaller } from "@studio/core/tools/guard";
import type { ChangeAbout, ChangeField } from "@studio/core/assistant/types";
import { formatInZone, fromLocalInput } from "@studio/core/blog/time";
import { CATALOGUE } from "../catalogue";
import type { Operation, StudioDeps } from "../operation";
import { runOperation, type CallError } from "../run";
import { pathParams } from "../schema";

/**
 * What a change is about, in words for the person who decides. All of it is read from the Studio: the model gives only
 * the values that would be written, so a card cannot say something else than what would happen.
 */

type Data = Record<string, unknown>;
export type AboutResult = { ok: true; about: ChangeAbout } | { ok: false; error: CallError };

const LABELS: Record<string, string> = {
  accountId: "Account",
  accountIds: "Accounts",
  app: "App",
  at: "Time",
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
  name: "Name",
  nextFreeSlot: "Time",
  note: "Note",
  plannedFor: "Planned for",
  position: "Position",
  postingTimes: "Posting times",
  seoTitle: "SEO title",
  shortLinks: "Short links",
  slug: "Address",
  social: "Social posting",
  tags: "Tags",
  text: "Text",
  title: "Title",
  topics: "Topics",
  version: "Version",
  versions: "Versions per network",
  websites: "Other websites",
  writingSkillId: "Writing skill",
};
const labelOf = (field: string) => LABELS[field] ?? field;

const MAX_ITEM = 90;
const MAX_VALUE = 100_000;
const short = (text: string, max = MAX_ITEM) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 3).trimEnd()}...`;
};

/** Reads through the catalogue, so the member's permissions and apps decide what a card may show. */
function reader(studio: StudioDeps, caller: ToolCaller) {
  const lists = new Map<string, Promise<Data[]>>();
  const read = (name: string, input: Data) =>
    runOperation(
      studio,
      caller,
      CATALOGUE.find((o) => o.name === name)!,
      input,
    );
  async function all(name: string, input: Data, key: string): Promise<Data[]> {
    const found: Data[] = [];
    let cursor: string | null = null;
    do {
      const page = await read(name, { ...input, limit: 100, ...(cursor ? { cursor } : {}) });
      if (!page.ok) break;
      found.push(...(page.data[key] as Data[]));
      cursor = page.data.nextCursor as string | null;
    } while (cursor && found.length < 2_000);
    return found;
  }
  const once = (name: string, load: () => Promise<Data[]>) => {
    if (!lists.has(name)) lists.set(name, load());
    return lists.get(name)!;
  };
  return {
    read,
    accounts: () => once("accounts", () => all("list_social_accounts", {}, "items")),
    ideas: () => once("ideas", () => all("list_ideas", {}, "items")),
    skills: () => once("skills", () => all("list_writing_skills", {}, "items")),
    apps: () =>
      once("apps", async () => {
        const info = await read("studio_info", {});
        return info.ok ? (info.data.apps as Data[]) : [];
      }),
  };
}
type Reader = ReturnType<typeof reader>;

const accountName = (a: Data) => `${a.name as string} (${NETWORK_NAMES[a.network as NetworkId]})`;
const nameIn = (rows: Data[], key: string, value: unknown, name: (row: Data) => string) => {
  const row = rows.find((r) => r[key] === value);
  return row ? name(row) : String(value);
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
async function spoken(r: Reader, studio: StudioDeps, field: string, value: unknown): Promise<string> {
  if (value === undefined || value === null || value === "") return field === "app" ? "Every app" : "";
  if (field === "app") return appName(r, value);
  if (field === "accountId") return nameIn(await r.accounts(), "id", value, accountName);
  if (field === "writingSkillId") return nameIn(await r.skills(), "id", value, (s) => s.name as string);
  if (field === "nextFreeSlot") return "The next free posting time";
  if (field === "at" && typeof value === "string") {
    const at = fromLocalInput(value, studio.timeZone);
    return at
      ? `${formatInZone(at, studio.timeZone, "EEEE d MMMM yyyy, HH:mm")} (${studio.timeZone})`
      : value;
  }
  if (typeof value === "boolean") return value ? "On" : "Off";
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

type Target = { item: string | null; link: string | null; before: Data; revision: string | null };
const NOTHING: Target = { item: null, link: null, before: {}, revision: null };
const missing = (what: string): CallError => ({
  code: "not_found",
  message: `${what} was not found.`,
  requestId: null,
});

/** The item an operation changes, from its address. A deleted post cannot be read, so bringing it back names none. */
async function targetOf(
  r: Reader,
  operation: Operation,
  input: Data,
): Promise<Target | { error: CallError }> {
  const { path } = operation.http;
  const id = String(input.id ?? "");
  if (operation.name === "undelete_post") return NOTHING;
  if (path.startsWith("/posts/{id}")) {
    const post = await r.read("get_post", { id });
    if (!post.ok) return { error: post.error };
    const { data } = post;
    return {
      item: (data.title as string) || "Post without a title",
      link: `/posts/${id}`,
      before: data,
      revision: data.revision as string,
    };
  }
  if (path.startsWith("/social-posts/{id}")) {
    const post = await r.read("read_social_post", { id });
    if (!post.ok) return { error: post.error };
    const { data } = post;
    return {
      item: short(data.text as string) || "Social post without a text",
      link: `/compose?post=${id}`,
      before: {
        ...data,
        accountIds: (data.accounts as Data[]).map((a) => a.id),
        fileIds: (data.files as Data[]).map((f) => f.id),
      },
      revision: data.revision as string,
    };
  }
  if (path.startsWith("/files/{id}")) {
    const file = await r.read("get_file", { id });
    if (!file.ok) return { error: file.error };
    return {
      item: file.data.fileName as string,
      link: "/files",
      before: file.data,
      revision: file.data.revision as string,
    };
  }
  if (path.startsWith("/ideas/{id}")) {
    const idea = (await r.ideas()).find((i) => i.id === id);
    if (!idea) return { error: missing("That idea") };
    return {
      item: short(idea.text as string),
      link: "/plan",
      before: idea,
      revision: idea.revision as string,
    };
  }
  if (path.startsWith("/writing-skills/{id}")) {
    const skill = (await r.skills()).find((s) => s.id === id);
    if (!skill) return { error: missing("That writing skill") };
    return {
      item: skill.name as string,
      link: "/plan/skills",
      before: skill,
      revision: skill.revision as string,
    };
  }
  if (path.startsWith("/accounts/{id}")) {
    const account = (await r.accounts()).find((a) => a.id === id);
    if (!account) return { error: missing("That account") };
    return { item: accountName(account), link: "/accounts", before: account, revision: null };
  }
  if (path.startsWith("/apps/{slug}")) {
    const app = (await r.apps()).find((a) => a.slug === input.slug);
    if (!app) return { error: missing("That app") };
    if (!path.includes("/terms/{id}"))
      return { item: app.name as string, link: null, before: app, revision: null };
    const terms = await r.read("list_app_terms", { slug: input.slug });
    if (!terms.ok) return { error: terms.error };
    const term = (terms.data.terms as Data[]).find((t) => t.id === id);
    if (!term) return { error: missing("That category or tag") };
    return {
      item: `${term.name as string} (${app.name as string})`,
      link: "/categories",
      before: term,
      revision: null,
    };
  }
  return NOTHING;
}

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
  const left = new Set([...pathParams(operation), "revision"]);
  // A draft from an idea comes as one object; its parts are what the person wants to read.
  const values = { ...input, ...((input.draft as Data | undefined) ?? {}) } as Data;
  const fields: ChangeField[] = [];
  for (const [field, value] of Object.entries(values)) {
    if (left.has(field) || field === "draft" || value === undefined) continue;
    const after = (await spoken(r, studio, field, value)).slice(0, MAX_VALUE);
    const known = field in target.before && operation.http.method !== "POST";
    const before = known ? (await spoken(r, studio, field, target.before[field])).slice(0, MAX_VALUE) : null;
    if (before === after || (before === null && after === "")) continue;
    fields.push({ label: labelOf(field), before, after });
  }
  return {
    ok: true,
    about: {
      title: operation.title,
      item: target.item,
      link: operation.name === "delete_post" ? null : target.link,
      fields,
      public: operation.marks.public,
      destructive: operation.marks.destructive,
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
