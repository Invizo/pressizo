"use client";

import { cn, CheckIcon, SheetContent, Sheet, useToast } from "@studio/ui";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { isInTable } from "@tiptap/pm/tables";
import { Fragment, useMemo } from "react";
import {
  changeDepth,
  depthMoves,
  duplicateUnit,
  kindOf,
  placeNextTo,
  removeUnit,
  shiftUnit,
  TEXT_KINDS,
  turnInto,
  type Unit,
} from "../../../lib/docs-editor/blocks";
import { docsText as t } from "../../../lib/docs-text";
import { useEditorUse } from "./editor-use";

export type MenuRow = {
  key: string;
  label: string;
  keys?: string;
  /** Set on the kinds a block can be turned into: whether it is this kind now. */
  on?: boolean;
  disabled?: boolean;
  run: () => void;
};
export type MenuGroup = { label?: string; rows: MenuRow[] };

const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
/** "Mod B" as this computer writes it. */
export const keysOf = (keys: string) =>
  isMac()
    ? keys.replaceAll("Mod", "⌘").replaceAll("Alt", "⌥").replaceAll("Shift", "⇧")
    : keys.replaceAll("Mod", "Ctrl");

/** The one list of what can be done with a block, for the menu at its handle and for the sheet on a phone. */
export function useBlockMenu(): (editor: Editor, unit: Unit) => MenuGroup[] {
  const use = useEditorUse();
  const { show } = useToast();
  return useMemo(
    () => (editor, unit) => {
      const { doc } = editor.state;
      const kind = kindOf(doc, unit);
      const { inside, out } = depthMoves(doc, unit);
      const { name } = unit.node.type;
      const change = (work: (tr: Transaction) => unknown) => () => {
        const { tr } = editor.state;
        work(tr);
        if (tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
      };
      const b = t.block;
      const groups: MenuGroup[] = [];
      if (kind)
        groups.push({
          label: b.turn,
          rows: TEXT_KINDS.map((k) => ({
            key: k,
            label: t.kinds[k],
            on: k === kind,
            run: change((tr) => k !== kind && turnInto(tr, unit, k)),
          })),
        });
      if (name === "picture" || name === "ideaList")
        groups.push({
          rows: [
            {
              key: "change",
              label: name === "picture" ? t.picture.edit : t.ideas.change,
              run: () => use.change(editor, unit),
            },
          ],
        });
      if (name === "table" && isInTable(editor.state)) {
        const chain = () => editor.chain().focus();
        groups.push({
          rows: [
            { key: "row", label: b.table.rowBelow, run: () => chain().addRowAfter().run() },
            { key: "column", label: b.table.columnRight, run: () => chain().addColumnAfter().run() },
            {
              key: "noRow",
              label: b.table.deleteRow,
              disabled: !editor.can().deleteRow(),
              run: () => chain().deleteRow().run(),
            },
            {
              key: "noColumn",
              label: b.table.deleteColumn,
              disabled: !editor.can().deleteColumn(),
              run: () => chain().deleteColumn().run(),
            },
          ],
        });
      }
      groups.push({
        rows: [
          {
            key: "up",
            label: b.up,
            keys: "Alt Shift ↑",
            disabled: placeNextTo(doc, unit, -1) === null,
            run: change((tr) => shiftUnit(tr, unit, -1)),
          },
          {
            key: "down",
            label: b.down,
            keys: "Alt Shift ↓",
            disabled: placeNextTo(doc, unit, 1) === null,
            run: change((tr) => shiftUnit(tr, unit, 1)),
          },
          {
            key: "in",
            label: b.in,
            keys: "Tab",
            disabled: !inside,
            run: change((tr) => changeDepth(tr, unit, 1)),
          },
          {
            key: "out",
            label: b.out,
            keys: "Shift Tab",
            disabled: !out,
            run: change((tr) => changeDepth(tr, unit, -1)),
          },
        ],
      });
      groups.push({
        rows: [
          { key: "copy", label: b.copy, keys: "Mod Shift D", run: change((tr) => duplicateUnit(tr, unit)) },
          { key: "comment", label: b.comment, keys: "Mod Alt M", run: () => use.comment(editor, unit) },
          {
            key: "link",
            label: b.link,
            run: () => {
              const address = `${location.origin}/docs/${use.docId}#b-${unit.node.attrs.id as string}`;
              navigator.clipboard.writeText(address).then(
                () => show({ title: b.linkCopied, tone: "success" }),
                () => show({ title: t.said.markdownFailed, tone: "error" }),
              );
            },
          },
          { key: "delete", label: b.delete, run: change((tr) => removeUnit(tr, unit)) },
        ],
      });
      return groups;
    },
    [use, show],
  );
}

/** The same menu as a sheet at the bottom, where a finger reaches it. */
export function BlockSheet({
  editor,
  title,
  groups,
  onClose,
}: {
  editor: Editor;
  title: string;
  groups: MenuGroup[] | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={groups !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        title={title}
        side="bottom"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // What the choice opened has the focus already. Without one the writing goes on.
          if (document.activeElement === document.body) editor.view.focus();
        }}
      >
        <div className="grid gap-1 p-2 pb-4">
          {(groups ?? []).map((group, n) => (
            <Fragment key={n}>
              {n > 0 ? <div className="mx-2 h-px bg-border" /> : null}
              {group.label ? (
                <p className="px-2 pt-1 text-xs font-medium text-text-2">{group.label}</p>
              ) : null}
              <div className={cn("grid", group.label && "grid-cols-2")}>
                {group.rows.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    disabled={row.disabled}
                    aria-pressed={row.on}
                    onClick={() => {
                      onClose();
                      row.run();
                    }}
                    className={cn(
                      "flex min-h-tap items-center justify-between gap-2 rounded-md px-2 text-left text-base hover:bg-hover disabled:text-text-2",
                      row.on && "bg-nav-on font-medium",
                    )}
                  >
                    {row.label}
                    {row.on ? <CheckIcon size={16} /> : null}
                  </button>
                ))}
              </div>
            </Fragment>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
