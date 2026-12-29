import { docsText as t } from "../docs-text";
import { TEXT_KINDS, type TextKind } from "./blocks";

/** What the "/" list offers, and how it is found by what somebody types after the slash. */

export type StudioKind =
  | "picture"
  /** Only words in cells, a part of the text. */
  | "table"
  /** With columns of a kind and views, a doc of its own. */
  | "newTable"
  | "tableView"
  | "line"
  | "mention"
  | "newDoc"
  | "docLink"
  | "post"
  | "ideas";
export type AddKind = TextKind | StudioKind;
export type AddItem = { kind: AddKind; label: string; hint: string; group: string };

/** Other words people know these blocks by. */
const ALSO: Partial<Record<AddKind, string>> = {
  text: "paragraph plain",
  heading: "title h1 h2",
  subheading: "title h3",
  todo: "task check checkbox todo",
  bullet: "bullets points unordered",
  number: "ordered 1.",
  toggle: "fold collapse details",
  quote: "cite citation",
  note: "box callout info",
  picture: "image photo file upload",
  table: "grid rows columns simple",
  newTable: "database board kanban calendar list grid rows columns",
  tableView: "database existing board view",
  line: "divider rule separator hr",
  mention: "person people date day @",
  newDoc: "page subpage",
  docLink: "page",
  post: "blog social",
  ideas: "plan content calendar",
};

export type AddRights = { files: boolean; posts: boolean; plan: boolean };

export function addItems(rights: AddRights): AddItem[] {
  const item = (kind: AddKind, label: string, group: string): AddItem => ({
    kind,
    label,
    hint: t.add.hints[kind],
    group,
  });
  return [
    ...TEXT_KINDS.map((kind) => item(kind, t.kinds[kind], t.add.turn)),
    ...(rights.files ? [item("picture", t.add.picture, t.add.put)] : []),
    item("newTable", t.add.newTable, t.add.put),
    item("table", t.add.table, t.add.put),
    item("line", t.add.line, t.add.put),
    item("mention", t.add.mention, t.add.studio),
    item("newDoc", t.add.newDoc, t.add.studio),
    item("docLink", t.add.docLink, t.add.studio),
    item("tableView", t.add.tableView, t.add.studio),
    ...(rights.posts ? [item("post", t.add.post, t.add.studio)] : []),
    ...(rights.plan ? [item("ideas", t.add.ideas, t.add.studio)] : []),
  ];
}

/** Every word somebody typed has to begin a word of the name. Those whose name begins with it come first. */
export function matching(items: readonly AddItem[], typed: string): AddItem[] {
  const asked = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (asked.length === 0) return [...items];
  const rank = (item: AddItem): number => {
    const own = item.label.toLowerCase();
    const words = own.split(/[\s-]+/);
    if (own.replaceAll("-", "").startsWith(asked.join(" ").replaceAll("-", ""))) return 0;
    const also = (ALSO[item.kind] ?? "").split(" ");
    if (asked.every((a) => words.some((w) => w.startsWith(a)))) return 1;
    return asked.every((a) => [...words, ...also].some((w) => w.startsWith(a))) ? 2 : 3;
  };
  return items
    .map((item, at) => ({ item, at, rank: rank(item) }))
    .filter((x) => x.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((x) => x.item);
}
