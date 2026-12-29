import MarkdownIt from "markdown-it";
import type { StateBlock, Token } from "markdown-it";
import { isDay, isDocAddress, isMonth, isUuid, isViewId, type DocBlock, type DocJson } from "./schema";

/**
 * A doc as Markdown and back. The browser uses it to copy a doc, the server to make a blog draft and to give docs to
 * connected tools. Names are looked up by the caller, so a text never holds what its reader may not see.
 */
export type NameLookup = {
  person?: (id: string) => string | null;
  doc?: (id: string) => string | null;
  post?: (kind: "blog" | "social", id: string) => string | null;
};

/** What a post cannot have as it is in a doc. The page says it in words before a draft is made. */
export type PostChange =
  "to_dos" | "toggles" | "notes" | "lines" | "crossed_out" | "pictures" | "studio_blocks" | "mentions";

export type MarkdownOptions = {
  /**
   * "post": only what a post can hold. "copy": everything Markdown knows. "tool": all of a doc, with signs that
   * `markdownToDoc` reads again (`STUDIO_MARKDOWN` says which).
   */
  for: "copy" | "post" | "tool";
  names?: NameLookup;
  /** The address of a picture, or null to leave it out. */
  picture?: (media: string, alt: string) => string | null;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** "14 March 2027", as days are written in docs. */
export function dayInWords(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

const escapeText = (text: string) => text.replace(/[\\`*_[\]<>|~]/g, (c) => `\\${c}`);
/** Signs that only mean something at the start of a line. */
const escapeStart = (line: string) =>
  line.replace(/^(\s*)([-+#=])/, "$1\\$2").replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
const indent = (text: string, by: number) =>
  text
    .split("\n")
    .map((line, i) => (i === 0 || line === "" ? line : " ".repeat(by) + line))
    .join("\n");

type Kind = "doc" | "blog" | "social";

/** In place of a view: the table opens with its first one. */
const FIRST_VIEW = "first";

const planQuery = (filter: Record<string, unknown>) =>
  new URLSearchParams(
    ["app", "month", "topic"].flatMap((key): [string, string][] =>
      filter[key] ? [[key, String(filter[key])]] : [],
    ),
  ).toString();

export function docToMarkdown(
  doc: DocJson,
  options: MarkdownOptions,
): { markdown: string; changed: PostChange[] } {
  const post = options.for === "post";
  const tool = options.for === "tool";
  const changed = new Set<PostChange>();
  const note = (what: PostChange) => {
    if (post) changed.add(what);
  };

  const inline = (nodes: readonly DocBlock[] | undefined): string => {
    let out = "";
    for (const node of nodes ?? []) {
      if (node.type === "hardBreak") out += "\\\n";
      else if (node.type === "mention") out += mention(node);
      else if (node.type === "text") out += marked(node);
    }
    return out;
  };

  function mention(node: DocBlock): string {
    const { kind, id } = node.attrs as { kind: string; id: string };
    if (kind === "day") return tool ? `[@${dayInWords(id)}](day:${id})` : dayInWords(id);
    note("mentions");
    if (kind === "person") {
      const name = escapeText(options.names?.person?.(id) ?? "somebody");
      return tool ? `[@${name}](person:${id})` : name;
    }
    return named(kind as Kind, id, "@") || (kind === "doc" ? "a doc" : "a post");
  }

  /** The title of a doc or a post, for a tool with the page it is on. Empty without a title to show. */
  function named(kind: Kind, id: string, sign = ""): string {
    const name = kind === "doc" ? options.names?.doc?.(id) : options.names?.post?.(kind, id);
    const words = escapeText(name ?? "");
    const page = { doc: `/docs/${id}`, blog: `/posts/${id}`, social: `/compose?post=${id}` }[kind];
    return tool ? `[${sign}${words || (kind === "doc" ? "a doc" : "a post")}](${page})` : words;
  }

  function marked(node: DocBlock): string {
    const has = (type: string) => node.marks?.some((m) => m.type === type);
    // Signs around spaces at the end would not be read as signs.
    const [, before = "", words = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(node.text ?? "") ?? [];
    if (!words) return before + after;
    let text = escapeText(words);
    if (has("strike")) {
      if (post) note("crossed_out");
      else text = `~~${text}~~`;
    }
    if (has("italic")) text = post ? `_${text}_` : `*${text}*`;
    if (has("bold")) text = `**${text}**`;
    const href = node.marks?.find((m) => m.type === "link")?.attrs?.href;
    if (typeof href === "string" && !(post && href.startsWith("/")))
      text = `[${text}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
    return before + text + after;
  }

  const line = (node: DocBlock) => {
    const text = inline(node.content);
    return text
      .split("\n")
      .map((l) => escapeStart(l.trimStart()))
      .join("\n")
      .trimEnd();
  };

  const list = (node: DocBlock, mark: (item: DocBlock, index: number) => string): string =>
    (node.content ?? [])
      .map((item, i) => {
        const sign = mark(item, i);
        const [first, ...rest] = item.content ?? [];
        const head = first ? line(first) : "";
        const more = blocks(rest);
        // A list inside follows at once; anything else needs an empty line to stay its own block.
        const gap = rest[0] && /List$/.test(rest[0].type) ? "\n" : "\n\n";
        return indent(`${sign}${head}${more ? gap + more : ""}`, sign.startsWith("- [") ? 2 : sign.length);
      })
      .join("\n");

  function table(node: DocBlock): string {
    const rows = (node.content ?? []).map((row) =>
      (row.content ?? []).map((cell) =>
        (cell.content ?? [])
          .map((p) => inline(p.content).replace(/\\?\n/g, " "))
          .join(" ")
          .trim(),
      ),
    );
    const width = Math.max(...rows.map((r) => r.length), 1);
    const write = (cells: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
    const [head = [], ...body] = rows;
    return [write(head), write(Array(width).fill("---") as string[]), ...body.map(write)].join("\n");
  }

  const quoted = (text: string) =>
    text
      .split("\n")
      .map((l) => (l ? `> ${l}` : ">"))
      .join("\n");

  function block(node: DocBlock): string {
    switch (node.type) {
      case "paragraph":
        return line(node);
      case "heading":
        return `${"#".repeat(node.attrs?.level === 3 ? 3 : 2)} ${inline(node.content).replace(/\\?\n/g, " ").trim()}`;
      case "bulletList":
        return list(node, () => "- ");
      case "orderedList": {
        const start = typeof node.attrs?.start === "number" ? node.attrs.start : 1;
        return list(node, (_, i) => `${start + i}. `);
      }
      case "taskList":
        note("to_dos");
        return list(node, (item) => (post ? "- " : item.attrs?.checked ? "- [x] " : "- [ ] "));
      case "toggle": {
        note("toggles");
        const [title, ...rest] = node.content ?? [];
        const words = inline(title?.content).replace(/\\?\n/g, " ").trim();
        if (tool)
          return [`<details>\n<summary>${words}</summary>`, blocks(rest), "</details>"]
            .filter(Boolean)
            .join("\n\n");
        return [words ? `**${words.replace(/\*\*/g, "")}**` : "", blocks(rest)].filter(Boolean).join("\n\n");
      }
      case "note":
        note("notes");
        return quoted(
          // Only words can follow the sign at once; a list with its own numbers needs the empty line.
          `${tool ? `[!NOTE]\n${node.content?.[0]?.type === "paragraph" ? "" : "\n"}` : ""}${blocks(node.content ?? [])}`,
        );
      case "blockquote":
        return quoted(blocks(node.content ?? []));
      case "horizontalRule":
        note("lines");
        return post ? "" : "---";
      case "picture": {
        const alt = String(node.attrs?.alt ?? "");
        const media = String(node.attrs?.media);
        const address = tool ? `/api/media/${media}/file` : (options.picture?.(media, alt) ?? null);
        if (address) return `![${escapeText(alt)}](${address})`;
        note("pictures");
        return "";
      }
      case "docLink":
        note("studio_blocks");
        return post ? "" : named("doc", String(node.attrs?.doc));
      case "postLink":
        note("studio_blocks");
        return post ? "" : named(node.attrs?.kind as Kind, String(node.attrs?.post));
      case "ideaList":
        note("studio_blocks");
        return tool ? `[Ideas of the content plan](/plan?${planQuery(node.attrs ?? {})})` : "";
      case "tableView": {
        note("studio_blocks");
        const { table: id, view } = node.attrs as { table: string; view?: string | null };
        const words = escapeText(options.names?.doc?.(id) ?? "");
        return post ? "" : tool ? `[${words || "a table"}](/docs/${id}?view=${view ?? FIRST_VIEW})` : words;
      }
      case "table":
        return table(node);
      default:
        return "";
    }
  }

  function blocks(nodes: readonly DocBlock[]): string {
    const parts: string[] = [];
    let previous = "";
    for (const node of nodes) {
      const text = block(node);
      if (!text) continue;
      // Two lists of one kind in a row would be read as one list.
      if (!post && previous === node.type && /^(bullet|ordered|task)List$/.test(node.type)) parts.push(APART);
      parts.push(text);
      previous = node.type;
    }
    return parts.join("\n\n");
  }

  return { markdown: blocks(doc.content), changed: [...changed] };
}

/** What a tool has to know to write everything a doc can hold. It stands in the description of the text field. */
export const STUDIO_MARKDOWN =
  "Beyond usual Markdown: [@Name](person:ID) mentions a member and tells them, [@Title](/docs/ID) and [@Title](/posts/ID) mention a doc or a post, [@Date](day:2027-03-14) a day. A link to /docs/ID, /posts/ID or /compose?post=ID that stands alone in a paragraph is a card, and [Ideas](/plan?app=SLUG&month=2027-03&topic=TOPIC) alone lists ideas of the content plan. A link to /docs/TABLE_ID?view=first alone shows a table with its rows, with VIEW_ID in place of first in that view. A quote that begins with [!NOTE] is a note. <details>, <summary>Title</summary>, an empty line, the text, an empty line and </details> make a toggle. ![description](/api/media/FILE_ID/file) shows a picture of Files.";

/** Between two lists of one kind, which would be read as one list without it. */
const APART = "<!-- -->";
function apart(state: StateBlock, from: number, _until: number, silent: boolean): boolean {
  if (state.src.slice(state.bMarks[from]! + state.tShift[from]!, state.eMarks[from]).trim() !== APART)
    return false;
  if (!silent) state.line = from + 1;
  return true;
}

const plainParser = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });

/** `<details>` with a `<summary>`, whose inside is Markdown. One without an end stays text. */
function toggles(state: StateBlock, from: number, until: number, silent: boolean): boolean {
  const lineAt = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]).trim();
  if (state.sCount[from]! - state.blkIndent >= 4) return false;
  const open = /^<details(?:\s+open)?>/i.exec(lineAt(from));
  if (!open) return false;
  let head = lineAt(from).slice(open[0].length);
  let next = from + 1;
  while (!/<\/summary>/i.test(head) && next < until && next <= from + 5) head += ` ${lineAt(next++)}`;
  const title = /^\s*<summary>(.*?)<\/summary>\s*$/i.exec(head);
  if (!title) return false;
  let end = -1;
  for (let [n, depth] = [next, 1]; n < until; n++) {
    if (!state.isEmpty(n) && state.sCount[n]! < state.blkIndent) break;
    if (/^<details(?:\s+open)?>/i.test(lineAt(n))) depth += 1;
    else if (/^<\/details>$/i.test(lineAt(n)) && --depth === 0) {
      end = n;
      break;
    }
  }
  if (end < 0) return false;
  if (silent) return true;
  state.push("toggle_open", "details", 1);
  const words = state.push("inline", "", 0);
  words.content = title[1]!.trim();
  words.children = [];
  words.map = [from, next];
  const { lineMax } = state;
  state.lineMax = end;
  state.md.block.tokenize(state, next, end);
  state.lineMax = lineMax;
  state.push("toggle_close", "details", -1);
  state.line = end + 1;
  return true;
}
plainParser.block.ruler.before("fence", "apart", apart, { alt: ["paragraph", "reference", "blockquote"] });
const studioParser = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
studioParser.block.ruler.before("fence", "apart", apart, { alt: ["paragraph", "reference", "blockquote"] });
studioParser.block.ruler.before("fence", "toggles", toggles, {
  alt: ["paragraph", "reference", "blockquote", "list"],
});

const PAGE = /^\/(?:(docs)\/|(posts)\/|(compose)\?post=)([0-9a-f-]{36})$/;
/** The doc or post at an address of the Studio. */
function pageAt(href: string): { kind: Kind; id: string } | null {
  const [, docs, posts, , id = ""] = PAGE.exec(href) ?? [];
  return isUuid(id) ? { kind: docs ? "doc" : posts ? "blog" : "social", id } : null;
}
function mentionAt(href: string): DocBlock | null {
  const [, kind, id] = /^(person|day):(.+)$/.exec(href) ?? [];
  if (kind)
    return (kind === "day" ? isDay(id) : isUuid(id)) ? { type: "mention", attrs: { kind, id } } : null;
  const page = pageAt(href);
  return page && { type: "mention", attrs: page };
}
const TABLE = /^\/docs\/([^/?]+)\?view=(.+)$/;
function cardAt(href: string): DocBlock | null {
  const [, table, view] = TABLE.exec(href) ?? [];
  if (isUuid(table) && (view === FIRST_VIEW || isViewId(view)))
    return { type: "tableView", attrs: { table, ...(view === FIRST_VIEW ? {} : { view }) } };
  const page = pageAt(href);
  if (page)
    return page.kind === "doc"
      ? { type: "docLink", attrs: { doc: page.id } }
      : { type: "postLink", attrs: { kind: page.kind, post: page.id } };
  if (!/^\/plan(\?|$)/.test(href)) return null;
  const asked = new URLSearchParams(href.slice("/plan".length));
  const [app, month, topic] = ["app", "month", "topic"].map((key) => asked.get(key));
  const attrs = {
    ...(app && app.length <= 80 ? { app } : {}),
    ...(isMonth(month) ? { month } : {}),
    ...(topic && topic.length <= 40 ? { topic } : {}),
  };
  return { type: "ideaList", ...(Object.keys(attrs).length > 0 ? { attrs } : {}) };
}
const PICTURE = /^\/api\/media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/file$/;

type Marks = NonNullable<DocBlock["marks"]>;

/**
 * Markdown as a doc. What a doc cannot hold becomes text: code, raw HTML and pictures from other places. With `studio`
 * it also reads the signs of `STUDIO_MARKDOWN`, which nobody means who pastes a text.
 */
export function markdownToDoc(markdown: string, { studio = false }: { studio?: boolean } = {}): DocJson {
  const tokens = (studio ? studioParser : plainParser).parse(markdown, {});
  let at = 0;

  const text = (value: string, marks: Marks): DocBlock => ({
    type: "text",
    text: value,
    ...(marks.length ? { marks: marks.map((m) => ({ ...m })) } : {}),
  });

  /** The pieces of one line, and pictures of Files that stood in it. */
  function inline(token: Token | undefined): { content: DocBlock[]; pictures: DocBlock[] } {
    const content: DocBlock[] = [];
    const pictures: DocBlock[] = [];
    let marks: Marks = [];
    const add = (value: string) => {
      const last = content.at(-1);
      if (last?.type === "text" && JSON.stringify(last.marks ?? []) === JSON.stringify(marks))
        last.text += value;
      else if (value) content.push(text(value, marks));
    };
    const open = (type: string, attrs?: Record<string, unknown>) =>
      (marks = [...marks, attrs ? { type, attrs } : { type }]);
    const close = (type: string) => (marks = marks.filter((m) => m.type !== type));
    const parts = token?.children ?? [];
    for (let i = 0; i < parts.length; i++) {
      const t = parts[i]!;
      if (t.type === "strong_open") open("bold");
      else if (t.type === "strong_close") close("bold");
      else if (t.type === "em_open") open("italic");
      else if (t.type === "em_close") close("italic");
      else if (t.type === "s_open") open("strike");
      else if (t.type === "s_close") close("strike");
      else if (t.type === "link_open") {
        const href = t.attrGet("href");
        const mention =
          studio && href && parts[i + 1]?.content.startsWith("@") ? mentionAt(String(href)) : null;
        if (mention) {
          content.push(mention);
          while (parts[i + 1] && parts[i]!.type !== "link_close") i++;
        } else if (isDocAddress(href)) open("link", { href });
      } else if (t.type === "link_close") close("link");
      else if (t.type === "softbreak") add(" ");
      else if (t.type === "hardbreak") content.push({ type: "hardBreak" });
      else if (t.type === "image") {
        const media = PICTURE.exec(String(t.attrGet("src") ?? ""))?.[1];
        const alt = (t.children ?? []).map((c) => c.content).join("");
        if (media) pictures.push({ type: "picture", attrs: { media, alt: alt.slice(0, 500) } });
        else add(alt);
      } else add(t.content);
    }
    return { content, pictures };
  }

  const holding = (type: string, content: DocBlock[], attrs?: Record<string, unknown>): DocBlock => ({
    type,
    ...(attrs ? { attrs } : {}),
    ...(content.length ? { content } : {}),
  });

  /** Reads blocks until the token that closes the one they are in. */
  function until(closing: string | null): DocBlock[] {
    const out: DocBlock[] = [];
    while (at < tokens.length) {
      const token = tokens[at++]!;
      if (token.type === closing) break;
      if (token.type === "paragraph_open") {
        const { content, pictures } = inline(tokens[at++]);
        at++;
        // A line of a list stays a line.
        const card = studio && closing !== "list_item_close" ? cardOf(content) : null;
        if (card) out.push(card);
        else if (content.length > 0 || pictures.length === 0) out.push(holding("paragraph", content));
        out.push(...pictures);
      } else if (token.type === "heading_open") {
        const { content } = inline(tokens[at++]);
        at++;
        out.push(
          holding(
            "heading",
            content.filter((c) => c.type !== "hardBreak"),
            { level: Number(token.tag.slice(1)) <= 2 ? 2 : 3 },
          ),
        );
      } else if (token.type === "bullet_list_open") out.push(...list(until("bullet_list_close")));
      else if (token.type === "ordered_list_open") {
        const start = Number(token.attrGet("start") ?? 1);
        out.push({ ...holding("orderedList", until("ordered_list_close"), { start }) });
      } else if (token.type === "list_item_open") {
        const inside = until("list_item_close");
        // An item starts with a line, whatever the text has there.
        out.push(
          holding("listItem", inside[0]?.type === "paragraph" ? inside : [{ type: "paragraph" }, ...inside]),
        );
      } else if (token.type === "blockquote_open") {
        const inside = until("blockquote_close");
        const noted = studio ? withoutNoteSign(inside) : null;
        out.push(holding(noted ? "note" : "blockquote", filled(noted ?? inside)));
      } else if (token.type === "toggle_open") {
        const { content } = inline(tokens[at++]);
        const title = holding(
          "toggleTitle",
          content.filter((c) => c.type !== "hardBreak"),
        );
        out.push(holding("toggle", [title, ...filled(until("toggle_close"))]));
      }
      if (token.type === "hr") out.push({ type: "horizontalRule" });
      else if (token.type === "table_open") out.push(table());
      else if (token.type === "fence" || token.type === "code_block") out.push(...plain(token.content));
    }
    return out;
  }

  const filled = (content: DocBlock[]): DocBlock[] => (content.length ? content : [{ type: "paragraph" }]);

  /** The card for a line that is nothing but a link to a page of the Studio. */
  function cardOf(content: DocBlock[]): DocBlock | null {
    const [only, more] = content;
    const link = !more && only?.type === "text" && only.marks?.length === 1 ? only.marks[0]! : null;
    return link?.type === "link" ? cardAt(String(link.attrs?.href)) : null;
  }

  /** The blocks of a quote that begins with [!NOTE], without it. Null for any other quote. */
  function withoutNoteSign([first, ...rest]: DocBlock[]): DocBlock[] | null {
    const [start, ...words] = first?.type === "paragraph" ? (first.content ?? []) : [];
    const sign = start?.type === "text" && !start.marks ? /^\[!NOTE\]\s*/i.exec(start.text ?? "") : null;
    if (!sign) return null;
    const left = start!.text!.slice(sign[0].length);
    const content = [...(left ? [{ ...start!, text: left }] : []), ...words];
    return content.length > 0 ? [{ ...first!, content }, ...rest] : rest;
  }

  function plain(code: string): DocBlock[] {
    const lines = code.replace(/\n$/, "").split("\n");
    const content = lines.flatMap((l, i) => [
      ...(i > 0 ? [{ type: "hardBreak" }] : []),
      ...(l ? [text(l, [])] : []),
    ]);
    return [holding("paragraph", content)];
  }

  /** Items that start with a box are to-dos. A list with both becomes one list after the other. */
  function list(items: DocBlock[]): DocBlock[] {
    const out: DocBlock[] = [];
    for (const item of items) {
      const first = item.content?.[0]?.content?.[0];
      const box = first?.type === "text" ? /^\[([ xX])\](?:\s+|$)/.exec(first.text ?? "") : null;
      const type = box ? "taskList" : "bulletList";
      if (out.at(-1)?.type !== type) out.push({ type, content: [] });
      if (box) {
        const rest = (first!.text ?? "").slice(box[0].length);
        const line = item.content![0]!;
        const content = rest
          ? [{ ...first!, text: rest }, ...line.content!.slice(1)]
          : line.content!.slice(1);
        out.at(-1)!.content!.push({
          type: "taskItem",
          attrs: { checked: box[1] !== " " },
          content: [holding("paragraph", content), ...item.content!.slice(1)],
        });
      } else out.at(-1)!.content!.push(item);
    }
    return out;
  }

  function table(): DocBlock {
    const rows: DocBlock[] = [];
    for (let t = tokens[at++]; t && t.type !== "table_close"; t = tokens[at++]) {
      if (t.type === "tr_open") rows.push({ type: "tableRow", content: [] });
      else if (t.type === "th_open" || t.type === "td_open") {
        const { content } = inline(tokens[at++]);
        rows.at(-1)!.content!.push({
          type: t.type === "th_open" ? "tableHeader" : "tableCell",
          content: [holding("paragraph", content)],
        });
      }
    }
    return { type: "table", content: rows };
  }

  return { type: "doc", content: filled(until(null)) };
}
