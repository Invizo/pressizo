"use client";

import type { Editor } from "@tiptap/core";
import {
  BulletListIcon,
  CodeIcon,
  FilesIcon,
  LinkIcon,
  NumberListIcon,
  QuoteIcon,
  TableIcon,
} from "@studio/ui";
import { useEffect, useReducer, type ReactNode } from "react";
import { EditorToolbar } from "../editor/editor-toolbar";
import { editorText as t } from "../../lib/editor-text";
import { tableState, type TableAction } from "../../lib/editor/table";

export type RichAction =
  "h2" | "h3" | "bold" | "italic" | "link" | "ul" | "ol" | "quote" | "code" | "image" | "table";

export const ORDER: RichAction[] = [
  "h2",
  "h3",
  "bold",
  "italic",
  "link",
  "ul",
  "ol",
  "quote",
  "code",
  "image",
  "table",
];

export function isActive(editor: Editor, a: RichAction): boolean {
  switch (a) {
    case "h2":
      return editor.isActive("heading", { level: 2 });
    case "h3":
      return editor.isActive("heading", { level: 3 });
    case "bold":
      return editor.isActive("bold");
    case "italic":
      return editor.isActive("italic");
    case "link":
      return editor.isActive("link");
    case "ul":
      return editor.isActive("bulletList");
    case "ol":
      return editor.isActive("orderedList");
    case "quote":
      return editor.isActive("blockquote");
    case "code":
      return editor.isActive("code") || editor.isActive("codeBlock");
    case "image":
    case "table":
      return false;
  }
}

/** A table cell holds one line of text, so only these buttons do something there. */
const IN_CELL: RichAction[] = ["bold", "italic", "link", "code", "table"];

const TABLE_ACTIONS = Object.keys(t.rich.tableActions) as TableAction[];
export const isTableAction = (id: string): id is TableAction => id in t.rich.tableActions;

/** What each button shows. The Markdown toolbar uses the same faces, so switching mode moves nothing. */
export const FACE: Record<RichAction, ReactNode> = {
  h2: "H2",
  h3: "H3",
  bold: <strong>B</strong>,
  italic: <em>I</em>,
  link: <LinkIcon size={18} />,
  ul: <BulletListIcon size={18} />,
  ol: <NumberListIcon size={18} />,
  quote: <QuoteIcon size={18} />,
  code: <CodeIcon size={18} />,
  image: <FilesIcon size={18} />,
  table: <TableIcon size={18} />,
};

/** Buttons above a visual editor. `actions` limits them to what that editor can hold. */
export function RichToolbar({
  editor,
  disabled,
  onAction,
  actions = ORDER,
  label = t.toolbarLabel,
}: {
  editor: Editor | null;
  disabled: boolean;
  onAction: (a: RichAction | TableAction) => void;
  actions?: RichAction[];
  label?: string;
}) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!editor) return;
    editor.on("transaction", rerender);
    return () => {
      editor.off("transaction", rerender);
    };
  }, [editor]);

  const cell = editor ? tableState(editor) : null;

  return (
    <EditorToolbar
      label={label}
      onAction={(id) => onAction(id as RichAction | TableAction)}
      items={actions.map((a) => ({
        id: a,
        label: a === "table" && cell ? t.rich.tableEdit : t.toolbar[a].label,
        face: FACE[a],
        disabled: disabled || !editor || (!!cell && !IN_CELL.includes(a)),
        pressed: a === "image" || a === "table" ? undefined : editor ? isActive(editor, a) : false,
        menu:
          a === "table" && cell
            ? TABLE_ACTIONS.map((id) => ({
                id,
                label: t.rich.tableActions[id],
                disabled:
                  (id === "deleteRow" && !cell.canDeleteRow) ||
                  (id === "deleteColumn" && !cell.canDeleteColumn),
              }))
            : undefined,
      }))}
    />
  );
}
