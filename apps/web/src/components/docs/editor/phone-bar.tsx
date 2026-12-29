"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  cn,
  CommentIcon,
  LinkIcon,
  MoreIcon,
  PlusIcon,
  TextIcon,
} from "@studio/ui";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { currentUnit, kindOf, placeNextTo, shiftUnit } from "../../../lib/docs-editor/blocks";
import { ask } from "../../../lib/docs-editor/plugins";
import { docsText as t } from "../../../lib/docs-text";
import { BlockSheet, useBlockMenu, type MenuGroup } from "./block-menu";
import { useEditorUse } from "./editor-use";
import { toggleMark } from "./marks-bar";
import { useKeyboardHeight, useTouch } from "./placed";

/** What a pointer and keys do elsewhere, above the keyboard of a phone. With marked words it is about those. */
export function PhoneBar({ editor }: { editor: Editor }) {
  const use = useEditorUse();
  const touch = useTouch();
  const keyboard = useKeyboardHeight();
  const menu = useBlockMenu();
  const [sheet, setSheet] = useState<{ title: string; groups: MenuGroup[] } | null>(null);
  const now = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const unit = currentUnit(e.state);
      return {
        shown: e.isFocused && e.isEditable,
        marked: !e.state.selection.empty,
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        strike: e.isActive("strike"),
        up: unit !== null && placeNextTo(e.state.doc, unit, -1) !== null,
        down: unit !== null && placeNextTo(e.state.doc, unit, 1) !== null,
        turns: unit !== null && kindOf(e.state.doc, unit) !== null,
        unit: unit !== null,
      };
    },
  });
  if (!touch) return null;

  const move = (direction: 1 | -1) => {
    const unit = currentUnit(editor.state);
    const { tr } = editor.state;
    if (unit && shiftUnit(tr, unit, direction)) editor.view.dispatch(tr.scrollIntoView());
  };
  const open = (turn: boolean) => {
    const unit = currentUnit(editor.state);
    if (!unit) return;
    const groups = menu(editor, unit);
    const kinds = groups[0]?.label ? groups[0] : null;
    setSheet(
      turn && kinds
        ? { title: t.block.turn, groups: [{ rows: kinds.rows }] }
        : { title: t.phone.more, groups: groups.filter((g) => g !== kinds) },
    );
  };
  const button = (
    label: string,
    content: ReactNode,
    run: () => void,
    { on, off, look }: { on?: boolean; off?: boolean; look?: string } = {},
  ) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      disabled={off}
      onClick={run}
      className={cn(
        "grid h-tap min-w-10 flex-1 place-items-center rounded-md text-base active:bg-pressed aria-pressed:bg-pressed disabled:text-text-2",
        look,
      )}
    >
      {content}
    </button>
  );
  const marks = (
    <>
      {button(t.marks.bold, "B", () => toggleMark(editor, "bold"), { on: now.bold, look: "font-strong" })}
      {button(t.marks.italic, "I", () => toggleMark(editor, "italic"), { on: now.italic, look: "italic" })}
    </>
  );

  return createPortal(
    <>
      {now.shown ? (
        <div
          role="toolbar"
          aria-label={t.phone.label}
          data-print-hide=""
          style={{ bottom: keyboard }}
          onMouseDown={(e) => e.preventDefault()}
          className="fixed inset-x-0 z-50 flex items-center border-t border-border bg-surface px-1 py-0.5"
        >
          {now.marked ? (
            <>
              {marks}
              {button(t.marks.strike, "C", () => toggleMark(editor, "strike"), {
                on: now.strike,
                look: "line-through",
              })}
              {button(t.marks.link, <LinkIcon size={18} />, use.link)}
              {button(
                t.marks.comment,
                <CommentIcon size={18} />,
                () => {
                  const unit = currentUnit(editor.state);
                  if (unit) use.comment(editor, unit);
                },
                { off: !now.unit },
              )}
            </>
          ) : (
            <>
              {button(t.phone.add, <PlusIcon size={20} />, () =>
                editor.view.dispatch(ask(editor.state.tr, "/")),
              )}
              {button(t.phone.mention, "@", () => editor.view.dispatch(ask(editor.state.tr, "@")))}
              {button(t.phone.turn, <TextIcon size={18} />, () => open(true), { off: !now.turns })}
              {marks}
              {button(t.block.up, <ArrowUpIcon size={18} />, () => move(-1), { off: !now.up })}
              {button(t.block.down, <ArrowDownIcon size={18} />, () => move(1), { off: !now.down })}
              {button(t.phone.more, <MoreIcon size={18} />, () => open(false), { off: !now.unit })}
            </>
          )}
        </div>
      ) : null}
      <BlockSheet
        editor={editor}
        title={sheet?.title ?? ""}
        groups={sheet?.groups ?? null}
        onClose={() => setSheet(null)}
      />
    </>,
    document.body,
  );
}
