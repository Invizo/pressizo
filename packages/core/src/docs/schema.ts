import {
  Extension,
  getSchema,
  Mark,
  mergeAttributes,
  Node,
  textblockTypeInputRule,
  wrappingInputRule,
  type Extensions,
} from "@tiptap/core";
import { ListItem, OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import type { Node as DocNode, Schema } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import StarterKit from "@tiptap/starter-kit";

/**
 * The one description of what a doc can hold. The editor in the browser builds on these extensions, and the server
 * reads every text and every step through the same schema, so nothing is stored that the editor cannot show.
 */

export type DocJson = { type: "doc"; content: DocBlock[] };
export type DocBlock = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocBlock[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

export const DOC_LIMITS = {
  /** Characters of the stored JSON. */
  bytes: 2_000_000,
  /** Lines and blocks without lines. */
  blocks: 5_000,
  /** Blocks inside blocks. A list line counts twice, for the list and the line. */
  depth: 60,
  title: 200,
} as const;

export const MENTION_KINDS = ["person", "day", "doc", "blog", "social"] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];

/** The part of a page element that is read here. This package has no browser types. */
type PageElement = { getAttribute(name: string): string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
export const isDay = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
};
const shortText = (max: number) => (value: unknown) => typeof value === "string" && value.length <= max;

/** Web and mail addresses, and pages of the Studio itself. */
export function isDocAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  // Browsers leave out tabs and line breaks, so "/<tab>/example.com" would lead to another site.
  if (/^\/(?![/\\])[^\s\\\p{Cc}]*$/u.test(value)) return true;
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(value);
}

/** An attribute the schema checks, on the server as in the browser. */
const checked = (fallback: unknown, fits: (value: unknown) => boolean) => ({
  default: fallback,
  validate(value: unknown) {
    if (!fits(value)) throw new RangeError("This value does not belong here");
  },
});

/** An attribute that travels through the clipboard as `data-…`. */
const data = (name: string, key: string, fallback: unknown, fits: (value: unknown) => boolean) => ({
  ...checked(fallback, fits),
  parseHTML: (element: PageElement) => {
    const value = element.getAttribute(`data-${key}`);
    return fits(value) ? value : fallback;
  },
  renderHTML: (attrs: Record<string, unknown>) =>
    attrs[name] === null || attrs[name] === undefined ? {} : { [`data-${key}`]: String(attrs[name]) },
});

export const isBlockId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9]{8,16}$/.test(value);

/** Blocks that comments, notices and the menu of a block can point at. */
export const NAMED_BLOCKS = [
  "paragraph",
  "heading",
  "listItem",
  "taskItem",
  "toggle",
  "note",
  "blockquote",
  "horizontalRule",
  "picture",
  "docLink",
  "postLink",
  "ideaList",
  "tableView",
  "table",
] as const;

/** Two sizes. The title of the doc is the first level of the page, so these are the second and the third. */
const Heading = Node.create({
  name: "heading",
  group: "block",
  content: "inline*",
  defining: true,
  addAttributes() {
    return { level: { ...checked(2, (v) => v === 2 || v === 3), rendered: false } };
  },
  parseHTML() {
    return [1, 2, 3, 4, 5, 6].map((n) => ({ tag: `h${n}`, attrs: { level: n <= 2 ? 2 : 3 } }));
  },
  renderHTML({ node, HTMLAttributes }) {
    return [`h${node.attrs.level as number}`, HTMLAttributes, 0];
  },
  addInputRules() {
    return [
      textblockTypeInputRule({
        find: /^(#{1,3})\s$/,
        type: this.type,
        getAttributes: (match) => ({ level: match[1] === "#" ? 2 : 3 }),
      }),
    ];
  },
});

/** Numbers only. The library also turns "a." and "I." into lists, which happens by accident in a sentence. */
const Numbered = OrderedList.extend({
  addAttributes() {
    return {
      start: {
        ...checked(1, (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 100_000),
        parseHTML: (element: PageElement) => Number.parseInt(element.getAttribute("start") ?? "1", 10) || 1,
      },
    };
  },
  addInputRules() {
    return [
      wrappingInputRule({
        find: /^(\d{1,4})\.\s$/,
        type: this.type,
        getAttributes: (match) => ({ start: Number(match[1]) }),
        joinPredicate: (match, node) => node.childCount + (node.attrs.start as number) === Number(match[1]),
      }),
    ];
  },
});

/** The number of a block. Pasted text brings none, so a copy never has the number of what it was copied from. */
const BlockIds = Extension.create({
  name: "blockIds",
  addGlobalAttributes() {
    return [
      {
        types: [...NAMED_BLOCKS],
        attributes: {
          id: {
            ...checked(null, (v) => v === null || isBlockId(v)),
            keepOnSplit: false,
            parseHTML: () => null,
            renderHTML: (attrs) => (attrs.id ? { id: `b-${attrs.id as string}` } : {}),
          },
        },
      },
    ];
  },
});

const Address = Mark.create({
  name: "link",
  priority: 1000,
  inclusive: false,
  addAttributes() {
    return {
      href: {
        validate(value: unknown) {
          if (!isDocAddress(value)) throw new RangeError("This address is not allowed");
        },
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "a[href]",
        getAttrs: (element) => (isDocAddress(element.getAttribute("href")) ? null : false),
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["a", mergeAttributes(HTMLAttributes, { rel: "noopener noreferrer" }), 0];
  },
});

export const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "toggleTitle block+",
  defining: true,
  isolating: false,
  parseHTML() {
    return [{ tag: "details" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["details", mergeAttributes(HTMLAttributes, { open: "" }), 0];
  },
});

export const ToggleTitle = Node.create({
  name: "toggleTitle",
  content: "inline*",
  defining: true,
  parseHTML() {
    return [{ tag: "summary" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["summary", HTMLAttributes, 0];
  },
});

export const Note = Node.create({
  name: "note",
  group: "block",
  content: "block+",
  defining: true,
  parseHTML() {
    return [{ tag: "aside[data-note]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["aside", mergeAttributes(HTMLAttributes, { "data-note": "" }), 0];
  },
});

/** A picture from Files. It holds the number of the file, never an address. */
export const Picture = Node.create({
  name: "picture",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      media: data("media", "media", null, isUuid),
      alt: data("alt", "alt", "", shortText(500)),
    };
  },
  parseHTML() {
    return [{ tag: "figure[data-media]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["figure", HTMLAttributes];
  },
});

export const DocLink = Node.create({
  name: "docLink",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { doc: data("doc", "doc", null, isUuid) };
  },
  parseHTML() {
    return [{ tag: "div[data-doc]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", HTMLAttributes];
  },
});

const isPostKind = (value: unknown) => value === "blog" || value === "social";

export const PostLink = Node.create({
  name: "postLink",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { kind: data("kind", "kind", "blog", isPostKind), post: data("post", "post", null, isUuid) };
  },
  parseHTML() {
    return [{ tag: "div[data-post]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", HTMLAttributes];
  },
});

const orNothing = (fits: (value: unknown) => boolean) => (value: unknown) => value === null || fits(value);
export const isMonth = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** Ideas of the content plan: for an app, a month or a topic. */
export const IdeaList = Node.create({
  name: "ideaList",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      app: data("app", "app", null, orNothing(shortText(80))),
      month: data("month", "month", null, orNothing(isMonth)),
      topic: data("topic", "topic", null, orNothing(shortText(40))),
    };
  },
  parseHTML() {
    return [{ tag: "div[data-ideas]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-ideas": "" })];
  },
});

export const isViewId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9]{8,16}$/.test(value);

/** A table with columns and views (docs/table). The same one can stand in several docs. */
export const TableView = Node.create({
  name: "tableView",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      table: data("table", "table", null, isUuid),
      /** The view it opens with; the first one when there is none, or it was deleted. */
      view: data("view", "view", null, orNothing(isViewId)),
    };
  },
  parseHTML() {
    return [{ tag: "div[data-table]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", HTMLAttributes];
  },
});

/** A day is named by itself, everything else by its number. */
const namesSomething = (kind: unknown, id: unknown) => (kind === "day" ? isDay(id) : isUuid(id));

/** Names a person, a day, a doc or a post by its number. The name is looked up for whoever reads. */
export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      kind: data("kind", "kind", "person", (v) => (MENTION_KINDS as readonly unknown[]).includes(v)),
      id: data("id", "id", null, (v) => isUuid(v) || isDay(v)),
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-mention]",
        getAttrs: (element: PageElement) =>
          namesSomething(element.getAttribute("data-kind"), element.getAttribute("data-id")) ? null : false,
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-mention": "" })];
  },
});

const cellSize = checked(1, (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100);
const cellAttributes = {
  colspan: { ...cellSize, parseHTML: (e: PageElement) => Number(e.getAttribute("colspan")) || 1 },
  rowspan: { ...cellSize, parseHTML: (e: PageElement) => Number(e.getAttribute("rowspan")) || 1 },
  colwidth: checked(null, (v) => v === null),
};

/** Everything a doc can hold. The editor extends these with what only a browser needs. */
export function docExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: false,
      orderedList: false,
      listItem: false,
      code: false,
      codeBlock: false,
      underline: false,
      link: false,
      trailingNode: false,
    }),
    Heading,
    Numbered,
    ListItem,
    TaskList,
    TaskItem.extend({
      addAttributes() {
        const parent = this.parent?.() as { checked: object };
        return { checked: { ...parent.checked, ...checked(false, (v) => typeof v === "boolean") } };
      },
    }).configure({ nested: true }),
    Address,
    Toggle,
    ToggleTitle,
    Note,
    Picture,
    DocLink,
    PostLink,
    IdeaList,
    TableView,
    Mention,
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: "paragraph+", addAttributes: () => cellAttributes }),
    TableCell.extend({ content: "paragraph+", addAttributes: () => cellAttributes }),
    BlockIds,
  ];
}

let built: Schema | null = null;
export const docSchema = (): Schema => (built ??= getSchema(docExtensions()));

export const emptyDoc = (): DocJson => ({ type: "doc", content: [{ type: "paragraph" }] });

export type DocRefusal = "unknown" | "too_large";
export type ReadDoc = { ok: true; doc: DocNode; json: DocJson } | { ok: false; reason: DocRefusal };

/** A line, or a block that has no lines. */
const isLine = (node: DocNode) => node.isTextblock || (node.isBlock && node.isLeaf);

function tooManyBlocks(doc: DocNode): boolean {
  let lines = 0;
  const deep = (parent: DocNode, depth: number): boolean =>
    depth > DOC_LIMITS.depth ||
    parent.children.some((node) => {
      if (isLine(node)) lines += 1;
      return !node.isTextblock && !node.isLeaf && deep(node, depth + 1);
    });
  return deep(doc, 1) || lines > DOC_LIMITS.blocks;
}

/** What the schema cannot say about one value alone: whether the kind of a mention fits what it names. */
function strayMention(doc: DocNode): boolean {
  let stray = false;
  doc.descendants((node) => {
    if (node.type.name === "mention" && !namesSomething(node.attrs.kind, node.attrs.id)) stray = true;
    return !stray;
  });
  return stray;
}

/** Checks a text that came from outside. What a block does not know is left out; what does not belong is refused. */
export function parseDoc(value: unknown): ReadDoc {
  if (typeof value !== "object" || value === null || (value as { type?: unknown }).type !== "doc")
    return { ok: false, reason: "unknown" };
  try {
    const doc = docSchema().nodeFromJSON(value);
    doc.check();
    return finishDoc(doc);
  } catch {
    return { ok: false, reason: "unknown" };
  }
}

/** The stored form of a doc whose content was checked, unless it is too large. */
export function finishDoc(doc: DocNode): ReadDoc {
  if (tooManyBlocks(doc)) return { ok: false, reason: "too_large" };
  if (strayMention(doc)) return { ok: false, reason: "unknown" };
  const json = compact(doc.toJSON() as DocBlock) as DocJson;
  return JSON.stringify(json).length > DOC_LIMITS.bytes
    ? { ok: false, reason: "too_large" }
    : { ok: true, doc, json };
}

/** Without the values that say nothing, which would be most of a stored doc. */
function compact(node: DocBlock): DocBlock {
  const { attrs, content, ...rest } = node;
  const said = Object.entries(attrs ?? {}).filter(([, value]) => value !== null);
  return {
    ...rest,
    ...(said.length > 0 ? { attrs: Object.fromEntries(said) } : {}),
    ...(content ? { content: content.map(compact) } : {}),
  };
}

/** The words of one line: days as written, other mentions left out because their names are not in the doc. */
function lineWords(node: DocNode): string {
  if (node.type.name === "picture") return String(node.attrs.alt);
  let out = "";
  node.forEach((child) => {
    if (child.isText) out += child.text;
    else if (child.type.name === "hardBreak") out += " ";
    else if (child.type.name === "mention" && child.attrs.kind === "day") out += String(child.attrs.id);
  });
  return out;
}
const tidy = (words: string) => words.replace(/\s+/g, " ").trim();

const asNode = (doc: DocNode | DocJson): DocNode => ("nodeSize" in doc ? doc : docSchema().nodeFromJSON(doc));

/** The text for the search, one line for each line. */
export function wordsOf(doc: DocNode | DocJson): string {
  const lines: string[] = [];
  asNode(doc).descendants((node) => {
    if (!isLine(node)) return true;
    const words = tidy(lineWords(node));
    if (words) lines.push(words);
    return false;
  });
  return lines.join("\n");
}

export type IdeaFilterRef = { app: string | null; month: string | null; topic: string | null };
export type DocRefs = {
  people: string[];
  docs: string[];
  blog: string[];
  social: string[];
  media: string[];
  tables: string[];
  ideas: IdeaFilterRef[];
};

/** What a doc names by its number and has to be looked up for whoever reads it. */
export function refsIn(doc: DocNode | DocJson): DocRefs {
  const found = { people: new Set<string>(), docs: new Set<string>(), blog: new Set<string>() };
  const social = new Set<string>();
  const media = new Set<string>();
  const tables = new Set<string>();
  const ideas = new Map<string, IdeaFilterRef>();
  asNode(doc).descendants((node) => {
    const a = node.attrs as Record<string, string | null>;
    switch (node.type.name) {
      case "mention":
        if (a.kind === "person") found.people.add(a.id!);
        else if (a.kind === "doc") found.docs.add(a.id!);
        else if (a.kind === "blog") found.blog.add(a.id!);
        else if (a.kind === "social") social.add(a.id!);
        break;
      case "docLink":
        found.docs.add(a.doc!);
        break;
      case "postLink":
        (a.kind === "social" ? social : found.blog).add(a.post!);
        break;
      case "picture":
        media.add(a.media!);
        break;
      case "tableView":
        tables.add(a.table!);
        break;
      case "ideaList": {
        const filter = { app: a.app ?? null, month: a.month ?? null, topic: a.topic ?? null };
        ideas.set(ideaKey(filter), filter);
        break;
      }
    }
  });
  return {
    people: [...found.people],
    docs: [...found.docs],
    blog: [...found.blog],
    social: [...social],
    media: [...media],
    tables: [...tables],
    ideas: [...ideas.values()],
  };
}

export const ideaKey = (f: IdeaFilterRef) => JSON.stringify([f.app, f.month, f.topic]);

/** Whether a node of this kind, inside this parent, is a block of its own for the menu, comments and notices. */
export function isUnit(node: DocNode, parent: DocNode | null): boolean {
  const name = node.type.name;
  if (name === "listItem" || name === "taskItem") return true;
  if (!(NAMED_BLOCKS as readonly string[]).includes(name) || !parent) return false;
  return parent.type.name === "doc" || parent.type.name === "toggle" || parent.type.name === "note";
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
export function newBlockId(): string {
  // 36 does not divide 256, which matters for a secret and not for a number that only has to be a new one.
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(10)), (n) => LETTERS[n % 36]).join("");
}

/** Where blocks stand that have no number yet, or the same one as a block before them. */
export function unnumbered(doc: DocNode): number[] {
  const seen = new Set<string>();
  const found: number[] = [];
  doc.descendants((node, pos, parent) => {
    if (isUnit(node, parent)) {
      const id = node.attrs.id as string | null;
      if (id === null || seen.has(id)) found.push(pos);
      else seen.add(id);
    }
    return !node.isTextblock;
  });
  return found;
}

/** Comments and notices point at the number of a block, so every block of a new doc gets one. */
export function numberBlocks(doc: DocNode): DocNode {
  const tr = new Transform(doc);
  for (const pos of unnumbered(doc)) tr.setNodeAttribute(pos, "id", newBlockId());
  return tr.doc;
}

export type DocUnit = { id: string | null; type: string; words: string; pos: number };

/** Every block of a doc in its order, with its own words and without those of the blocks inside it. */
export function unitsOf(doc: DocNode | DocJson): DocUnit[] {
  const units: DocUnit[] = [];
  asNode(doc).descendants((node, pos, parent) => {
    if (isUnit(node, parent)) {
      const own: string[] = [];
      collectOwn(node, own);
      units.push({
        id: (node.attrs.id as string | null) ?? null,
        type: node.type.name,
        words: tidy(own.join(" ")),
        pos,
      });
    }
    return !node.isTextblock;
  });
  return units;
}

function collectOwn(node: DocNode, out: string[]): void {
  if (isLine(node)) {
    out.push(lineWords(node));
    return;
  }
  node.forEach((child) => {
    if (!isUnit(child, node)) collectOwn(child, out);
  });
}

/** Who is mentioned, and in which block. */
export function mentionsIn(doc: DocNode | DocJson): { member: string; block: string | null }[] {
  const out: { member: string; block: string | null }[] = [];
  const visit = (node: DocNode, block: string | null) => {
    node.forEach((child) => {
      const here = isUnit(child, node) ? ((child.attrs.id as string | null) ?? block) : block;
      if (child.type.name === "mention" && child.attrs.kind === "person")
        out.push({ member: child.attrs.id as string, block: here });
      visit(child, here);
    });
  };
  visit(asNode(doc), null);
  return out;
}
