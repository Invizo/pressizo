import type {
  Editor,
  JSONContent,
  MarkdownParseHelpers,
  MarkdownParseResult,
  MarkdownRendererHelpers,
  MarkdownToken,
} from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import type { Node as DocNode } from "@tiptap/pm/model";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import { isInTable, nextCell, selectedRect, selectionCell } from "@tiptap/pm/tables";

type Align = "left" | "right" | "center" | null;
type Grid = { rows: string[][]; aligns: Align[] };

const alignOf = (value: unknown): Align =>
  value === "left" || value === "right" || value === "center" ? value : null;

/** The cells of one written row. Pipes behind a backslash are text. */
function cellsOf(line: string): string[] {
  const cells = [""];
  for (const part of line.trim().match(/\\.|[^\\]|\\$/g) ?? []) {
    if (part === "|") cells.push("");
    else cells[cells.length - 1] += part;
  }
  if (cells.length > 1 && !cells[0]!.trim()) cells.shift();
  if (cells.length > 1 && !cells.at(-1)!.trim()) cells.pop();
  return cells.map((c) => c.trim());
}

function readSource(source: string): Grid {
  const [head = "", marks = "", ...body] = source.split("\n");
  return {
    rows: [head, ...body].map(cellsOf),
    aligns: cellsOf(marks).map((m) => {
      const left = m.startsWith(":");
      const right = m.endsWith(":");
      return left && right ? "center" : left ? "left" : right ? "right" : null;
    }),
  };
}

function readNode(node: JSONContent, h: MarkdownRendererHelpers): Grid {
  const rows = (node.content ?? []).map((row) =>
    (row.content ?? []).map((cell) =>
      h
        // A cell has no place for a picture: left out here, it makes the text differ.
        .renderChildren((cell.content?.[0]?.content ?? []).filter((part) => part.type !== "image"))
        .replace(/\s*\n\s*/g, " ")
        .replace(/\\.|\|/g, (m) => (m === "|" ? "\\|" : m))
        .trim(),
    ),
  );
  return { rows, aligns: (node.content?.[0]?.content ?? []).map((cell) => alignOf(cell.attrs?.align)) };
}

/** A written row may leave out its last cells, but may not have more than the header: those would be lost. */
function same(written: Grid, held: Grid): boolean {
  const width = held.aligns.length;
  return (
    written.rows.length === held.rows.length &&
    written.aligns.length === width &&
    held.aligns.every((a, i) => a === written.aligns[i]) &&
    held.rows.every(
      (row, r) => written.rows[r]!.length <= width && row.every((c, i) => c === (written.rows[r]![i] ?? "")),
    )
  );
}

const MARK = { left: ":--", right: "--:", center: ":-:" };

function write({ rows, aligns }: Grid): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const [head = [], ...body] = rows;
  return [line(head), line(aligns.map((a) => (a ? MARK[a] : "---"))), ...body.map(line)].join("\n");
}

const readTable = Table.config.parseMarkdown as (
  token: MarkdownToken,
  h: MarkdownParseHelpers,
) => MarkdownParseResult;

/**
 * A table keeps the text it was read from. As long as its cells still say the same, that text is written back, so
 * neither opening a post nor editing around a table changes how the author laid it out. A cell the editor cannot
 * hold differs from the text already on opening, which sends the post to Markdown mode (`checkBody`).
 */
const MarkdownTable = Table.extend({
  addAttributes() {
    return { ...this.parent?.(), source: { default: null, rendered: false } };
  },
  parseMarkdown: (token, h) => {
    const node = readTable(token, h) as JSONContent;
    return { ...node, attrs: { ...node.attrs, source: (token.raw ?? "").replace(/\n+$/, "") } };
  },
  renderMarkdown: (node, h) => {
    const held = readNode(node, h);
    const source = node.attrs?.source;
    return typeof source === "string" && same(readSource(source), held) ? source : write(held);
  },
});

/** Markdown has one header row on top, one alignment per column, no merged cells and no line breaks in a cell. */
function straighten(state: EditorState) {
  const tr = state.tr;
  const { tableHeader, tableCell, hardBreak } = state.schema.nodes;
  state.doc.descendants((table, tablePos) => {
    if (table.type.spec.tableRole !== "table") return true;
    const aligns: unknown[] = [];
    table.forEach((row, rowOffset, r) => {
      row.forEach((cell, cellOffset, c) => {
        if (r === 0) aligns.push(cell.attrs.align);
        const type = r === 0 ? tableHeader! : tableCell!;
        const align = aligns[c] ?? null;
        const { colspan, rowspan } = cell.attrs;
        const pos = tablePos + 1 + rowOffset + 1 + cellOffset;
        if (cell.type !== type || cell.attrs.align !== align || colspan !== 1 || rowspan !== 1)
          tr.setNodeMarkup(pos, type, { ...cell.attrs, align, colspan: 1, rowspan: 1, colwidth: null });
        cell.descendants((node: DocNode, offset) => {
          if (node.type === hardBreak)
            tr.replaceWith(pos + 1 + offset, pos + 2 + offset, state.schema.text(" "));
        });
      });
    });
    return false;
  });
  return tr.docChanged ? tr : null;
}

/** Enter goes to the cell below, and from the last row to the text after the table. */
function enter(editor: Editor): boolean {
  const { state, view } = editor;
  if (!isInTable(state)) return false;
  const below = nextCell(selectionCell(state), "vert", 1);
  const tr = state.tr;
  if (below) {
    tr.setSelection(TextSelection.near(tr.doc.resolve(below.pos + 1)));
  } else {
    const { tableStart, table } = selectedRect(state);
    const after = tableStart - 1 + table.nodeSize;
    if (!state.doc.resolve(after).nodeAfter?.isTextblock)
      tr.insert(after, state.schema.nodes.paragraph!.create());
    tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

const TableRules = Extension.create({
  name: "tableRules",
  priority: 1000,
  addKeyboardShortcuts() {
    const go = () => enter(this.editor);
    const stay = () => isInTable(this.editor.state);
    return { Enter: go, "Shift-Enter": stay, "Mod-Enter": stay };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (trs, _old, state) => (trs.some((t) => t.docChanged) ? straighten(state) : null),
      }),
    ];
  },
});

export const tableExtensions = [
  MarkdownTable.configure({ resizable: false }),
  TableRow,
  TableHeader.extend({ content: "paragraph" }),
  TableCell.extend({ content: "paragraph" }),
  TableRules,
];

/**
 * Puts a header and two rows of two cells after the block the caret is in, never inside a list or a quote, or in
 * place of an empty line. The caret goes to the first cell.
 */
export function insertTable(editor: Editor): void {
  const { state, view } = editor;
  const { table, tableRow, tableHeader, tableCell } = state.schema.nodes;
  const row = (type: typeof tableCell) =>
    tableRow!.create(
      null,
      [0, 1].map(() => type!.createAndFill()!),
    );
  const node = table!.create(null, [row(tableHeader), row(tableCell), row(tableCell)]);
  const { $to } = state.selection;
  const block = $to.depth ? $to.node(1) : null;
  const end = $to.depth ? $to.after(1) : $to.pos;
  const empty = block?.type.name === "paragraph" && block.content.size === 0;
  const at = empty ? end - block.nodeSize : end;
  const tr = state.tr.replaceWith(at, end, node);
  view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))).scrollIntoView());
}

export type TableAction =
  "rowBelow" | "columnLeft" | "columnRight" | "deleteRow" | "deleteColumn" | "deleteTable";

/** What can be deleted where the caret is, or null outside a table. A table keeps its header and one column. */
export function tableState(editor: Editor): { canDeleteRow: boolean; canDeleteColumn: boolean } | null {
  if (!isInTable(editor.state)) return null;
  const { top, left, right, map } = selectedRect(editor.state);
  return { canDeleteRow: top > 0, canDeleteColumn: right - left < map.width };
}

export function runTableAction(editor: Editor, action: TableAction): void {
  const chain = editor.chain().focus();
  switch (action) {
    case "rowBelow":
      chain.addRowAfter().run();
      break;
    case "columnLeft":
      chain.addColumnBefore().run();
      break;
    case "columnRight":
      chain.addColumnAfter().run();
      break;
    case "deleteRow":
      chain.deleteRow().run();
      break;
    case "deleteColumn":
      chain.deleteColumn().run();
      break;
    case "deleteTable":
      chain.deleteTable().run();
      break;
  }
}
