import { BODY_MAX, FIELD_LIMITS } from "@studio/core/blog/draft";
import type { SiteProfile } from "@studio/core/site/profile";
import YAML from "yaml";
import { editFrontmatter, type FieldChange } from "./frontmatter-edit";

/** A post as its file says it. Which fields the file has, and their names, is up to the site's setup. */
export type PostFile = {
  title: string;
  /** Empty when the site needs none and the post has none. */
  description: string;
  /** YYYY-MM-DD */
  date: string;
  /** Not on the site. Which field says so is part of the setup. */
  draft: boolean;
  cover?: string;
  coverAlt?: string;
  /** These three are undefined when the site has no field for them: they live in the Studio then. */
  tags?: string[];
  seoTitle?: string;
  canonicalUrl?: string;
  body: string;
};

export type Site = Pick<SiteProfile, "fields" | "description" | "keepUnknown">;

function validDay(day: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  );
}

/** One `key: value` line, quoted by YAML 1.1 rules so the site's own parser (which may read 1.1) agrees with ours. */
function line(key: string, value: string | boolean | string[]): string {
  return YAML.stringify({ [key]: value }, { lineWidth: 0, version: "1.1" }).replace(/\n$/, "");
}

/** The fields a post has on this site, in the order a new file gets them. An empty one is left out. */
function fieldsFor(post: PostFile, site: Site): { path: string; value: string | boolean | string[] }[] {
  const { fields } = site;
  const cover = post.cover?.trim() ?? "";
  const list: [string | null, string | boolean | string[]][] = [
    [fields.title, post.title.trim()],
    [fields.description, post.description.trim()],
    [fields.date, post.date],
    [fields.visibility.field, post.draft ? !fields.visibility.visibleWhen : fields.visibility.visibleWhen],
    [fields.cover, cover],
    [fields.coverAlt, cover ? (post.coverAlt?.trim() ?? "") : ""],
    [fields.tags, post.tags ?? []],
    [fields.seoTitle, post.seoTitle?.trim() ?? ""],
    [fields.canonicalUrl, post.canonicalUrl?.trim() ?? ""],
  ];
  return list.flatMap(([path, value]) => {
    const needed = path === fields.title || (path === fields.description && site.description.required);
    const empty = value === "" || (Array.isArray(value) && value.length === 0);
    return path === null || (empty && !needed) ? [] : [{ path, value }];
  });
}

/** The Markdown file of a new post: only the fields of the site's setup, whatever else `post` holds. */
export function serializePost(post: PostFile, site: Site): string {
  const flat: string[] = [];
  const groups = new Map<string, Record<string, unknown>>();
  for (const { path, value } of fieldsFor(post, site)) {
    const parts = path.split(".");
    if (parts.length === 1) {
      flat.push(path === site.fields.date ? `${path}: ${post.date}` : line(path, value));
      continue;
    }
    const name = parts[0]!;
    if (!groups.has(name)) {
      groups.set(name, {});
      flat.push(`\0${name}`);
    }
    let at = groups.get(name)!;
    for (const part of parts.slice(1, -1)) at = (at[part] ??= {}) as Record<string, unknown>;
    at[parts.at(-1)!] = path === site.fields.date ? DATE_MARK : value;
  }
  const lines = flat.map((l) =>
    l.startsWith("\0")
      ? line(l.slice(1), groups.get(l.slice(1)) as never).replace(DATE_MARK, () => post.date)
      : l,
  );
  const body = post.body === "" ? "" : post.body.endsWith("\n") ? post.body : `${post.body}\n`;
  return `---\n${lines.join("\n")}\n---\n\n${body}`;
}
/** Stands for the date in a group, because the library would put quotes around text that looks like one. */
const DATE_MARK = "studio-date-mark";

export type ParsedPost =
  | {
      ok: true;
      post: PostFile;
      /** Everything before the text of the post, word for word. A later save starts from it. */
      frontMatter: string;
      /** Fields the setup gives no meaning. */
      ignoredFields: string[];
    }
  | { ok: false; errors: string[] };

const blankToUndefined = (v: unknown): unknown => (v === "" || v === null ? undefined : v);

function dayOf(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value !== "string") return null;
  const day = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/.exec(value.trim())?.[1];
  return day && validDay(day) ? day : null;
}

const isGroup = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

/** The value at `cover.image`; undefined when it or its group is missing. */
function valueAt(raw: Record<string, unknown>, path: string | null): unknown {
  if (path === null) return undefined;
  let at: unknown = raw;
  for (const part of path.split(".")) {
    if (!isGroup(at) || !Object.hasOwn(at, part)) return undefined;
    at = at[part];
  }
  return at;
}

/**
 * Tags as text; undefined when the field holds something the Studio's own field cannot (groups, a comma inside a tag,
 * more or longer tags than it keeps). Such tags are left alone, because an edit would cut them.
 */
function tagsOf(value: unknown): string[] | undefined {
  const list = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : null;
  if (!list || list.some((t) => typeof t !== "string" && typeof t !== "number")) return undefined;
  const tags = list.map((t) => String(t).trim()).filter(Boolean);
  const fits = tags.length <= FIELD_LIMITS.tags && tags.every((t) => t.length <= FIELD_LIMITS.tag);
  return fits && !tags.some((t) => t.includes(",")) ? tags : undefined;
}

type Split = { open: string; inner: string; close: string; body: string };

function split(text: string): Split | null {
  const m = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$)(?:\r?\n)?)/.exec(text);
  return m ? { open: m[1]!, inner: m[2]!, close: m[3]!, body: text.slice(m[0].length) } : null;
}

function readYaml(inner: string): { ok: true; raw: Record<string, unknown> } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = YAML.parse(inner);
  } catch (error) {
    const first = error instanceof Error ? error.message.split("\n")[0] : "unknown problem";
    return { ok: false, error: `The frontmatter is not valid YAML: ${first}` };
  }
  return isGroup(data) ? { ok: true, raw: data } : { ok: false, error: "The frontmatter has no fields." };
}

function readFields(
  raw: Record<string, unknown>,
  site: Site,
): { ok: true; fields: Omit<PostFile, "body"> } | { ok: false; errors: string[] } {
  const { fields } = site;
  const errors: string[] = [];
  /** Longer than the editor holds: the first autosave would cut it without a word. */
  const fits = (path: string, value: string, limit: number): string => {
    if (value.length > limit)
      errors.push(`The ${path} is ${value.length} characters. The Studio holds at most ${limit}.`);
    return value;
  };
  /** Text, or a number: another site may write a title such as 2026 without quotes. */
  const words = (path: string | null, limit: number): string => {
    const value = blankToUndefined(valueAt(raw, path));
    if (path === null || value === undefined) return "";
    if (typeof value === "string") return fits(path, value.trim(), limit);
    if (site.keepUnknown && typeof value === "number") return String(value);
    errors.push(`The ${path} must be text.`);
    return "";
  };
  const optional = (path: string | null, limit: number): string | undefined => {
    const value = blankToUndefined(valueAt(raw, path));
    if (path === null || value === undefined) return undefined;
    if (typeof value === "string") return fits(path, value.trim(), limit) || undefined;
    errors.push(`The ${path} must be text.`);
    return undefined;
  };

  const title = words(fields.title, FIELD_LIMITS.title);
  if (!title) errors.push(`The ${fields.title} is missing or empty.`);
  const description = words(fields.description, FIELD_LIMITS.description);
  const { required, max } = site.description;
  if (!description && required) errors.push(`The ${fields.description} is missing or empty.`);
  else if (max !== null && description.length > max)
    errors.push(
      `The ${fields.description} is ${description.length} characters. The site allows at most ${max}.`,
    );
  const date = dayOf(valueAt(raw, fields.date));
  if (!date) errors.push(`The ${fields.date} is missing or is not a real day.`);
  const shown = blankToUndefined(valueAt(raw, fields.visibility.field));
  if (shown !== undefined && typeof shown !== "boolean")
    errors.push(`The ${fields.visibility.field} field must be true or false.`);
  const cover = optional(fields.cover, FIELD_LIMITS.cover);
  const coverAlt = optional(fields.coverAlt, FIELD_LIMITS.coverAlt);
  const seoTitle = optional(fields.seoTitle, FIELD_LIMITS.seoTitle);
  const canonicalUrl = optional(fields.canonicalUrl, FIELD_LIMITS.canonicalUrl);
  const tags = tagsOf(blankToUndefined(valueAt(raw, fields.tags)) ?? []);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    fields: {
      title,
      description,
      date: date!,
      // A post without the field is on the site: that is what the field being optional means.
      draft: shown !== undefined && shown !== fields.visibility.visibleWhen,
      ...(cover ? { cover } : {}),
      ...(coverAlt ? { coverAlt } : {}),
      ...(fields.tags && tags ? { tags } : {}),
      ...(fields.seoTitle ? { seoTitle: seoTitle ?? "" } : {}),
      ...(fields.canonicalUrl ? { canonicalUrl: canonicalUrl ?? "" } : {}),
    },
  };
}

/** Reads a post the way the site does (blank cover fields are no cover, a post without the draft field is visible). */
export function parsePost(text: string, site: Site): ParsedPost {
  const parts = split(text);
  if (!parts)
    return {
      ok: false,
      errors: [
        /^\uFEFF?\+\+\+/.test(text)
          ? "The frontmatter is TOML, between +++ lines. The Studio reads YAML between --- lines."
          : "The file does not start with frontmatter between two --- lines.",
      ],
    };
  const yaml = readYaml(parts.inner);
  if (!yaml.ok) return { ok: false, errors: [yaml.error] };
  const read = readFields(yaml.raw, site);
  if (!read.ok) return read;
  if (parts.body.length > BODY_MAX)
    return { ok: false, errors: [`The text is longer than the ${BODY_MAX} characters the Studio holds.`] };
  const { visibility, ...names } = site.fields;
  const known = new Set(
    [visibility.field, ...Object.values(names)].filter((n) => n !== null).map((n) => n.split(".")[0]!),
  );
  return {
    ok: true,
    post: { ...read.fields, body: parts.body.replace(/\r\n/g, "\n") },
    frontMatter: parts.open + parts.inner + parts.close,
    ignoredFields: Object.keys(yaml.raw).filter((k) => !known.has(k)),
  };
}

/** What stands above the text of a file; null when it is not frontmatter the Studio can read. */
export function frontMatterOf(text: string): string | null {
  const parts = split(text);
  return parts && readYaml(parts.inner).ok ? parts.open + parts.inner + parts.close : null;
}

/** The columns a post takes from its file. What the site has no field for stays as it is in the Studio. */
export const columnsOf = ({ post, frontMatter }: Extract<ParsedPost, { ok: true }>) => ({
  title: post.title,
  description: post.description,
  date: post.date,
  cover: post.cover ?? null,
  coverAlt: post.coverAlt ?? null,
  body: post.body,
  frontMatter,
  ...(post.tags === undefined ? {} : { tags: post.tags }),
  ...(post.seoTitle === undefined ? {} : { seoTitle: post.seoTitle || null }),
  ...(post.canonicalUrl === undefined ? {} : { canonicalUrl: post.canonicalUrl || null }),
});

export type WrittenPost = { ok: true; text: string; frontMatter: string } | { ok: false; reason: string };

/**
 * The file of a post that may exist already. `before` is what stood above its text (`frontMatter`). When the site
 * keeps what the Studio does not know, only the values that changed are replaced there and every other character
 * stays; otherwise the file is written from the fields alone.
 */
export function writePost(post: PostFile, site: Site, before: string | null): WrittenPost {
  const parts = site.keepUnknown && before !== null ? split(before) : null;
  if (!parts) {
    const text = serializePost(post, site);
    const made = split(text)!;
    return { ok: true, text, frontMatter: made.open + made.inner + made.close };
  }
  const yaml = readYaml(parts.inner);
  if (!yaml.ok) return { ok: false, reason: yaml.error };
  const { fields } = site;
  const now = new Map(fieldsFor(post, site).map((f) => [f.path, f.value]));
  const changes: FieldChange[] = [];
  const compare = (path: string | null, was: string | boolean) => {
    if (path === null) return;
    const value = now.get(path);
    if ((value ?? "") !== was) changes.push({ path: path.split("."), value });
  };
  const text = (path: string | null): string => {
    const value = valueAt(yaml.raw, path);
    return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  };
  for (const path of [fields.title, fields.description, fields.cover, fields.coverAlt])
    compare(path, text(path));
  if (dayOf(valueAt(yaml.raw, fields.date)) !== post.date)
    changes.push({ path: fields.date.split("."), value: post.date, day: true });
  const shown = blankToUndefined(valueAt(yaml.raw, fields.visibility.field));
  compare(fields.visibility.field, typeof shown === "boolean" ? shown : fields.visibility.visibleWhen);
  if (fields.tags && post.tags !== undefined) {
    const there = blankToUndefined(valueAt(yaml.raw, fields.tags));
    const was = tagsOf(there ?? []);
    if (!was && post.tags.length > 0)
      return {
        ok: false,
        reason: `The field "${fields.tags}" in this file holds more than the Studio can show, so it cannot be changed here. Take the tags out in the editor and change them on GitHub.`,
      };
    const tags = post.tags;
    if (was && (was.length !== tags.length || was.some((t, i) => t !== tags[i])))
      changes.push({
        path: fields.tags.split("."),
        value: tags.length === 0 ? undefined : typeof there === "string" ? tags.join(", ") : tags,
      });
  }
  if (post.seoTitle !== undefined) compare(fields.seoTitle, text(fields.seoTitle));
  if (post.canonicalUrl !== undefined) compare(fields.canonicalUrl, text(fields.canonicalUrl));

  const eol = parts.open.endsWith("\r\n") ? "\r\n" : "\n";
  const edited = editFrontmatter(parts.inner, changes, eol);
  if (!edited.ok) return edited;
  const body = eol === "\n" ? post.body : post.body.replace(/\r?\n/g, "\r\n");
  // A file that ended with the closing line has no line break to put a text behind.
  const close = body !== "" && !parts.close.endsWith("\n") ? parts.close + eol : parts.close;
  const frontMatter = parts.open + edited.text + close;
  return { ok: true, text: frontMatter + body, frontMatter };
}
