"use client";

import {
  CheckIcon,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
  GripIcon,
  PlusIcon,
} from "@studio/ui";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  addLineBelow,
  dropPlace,
  isBlank,
  moveUnitTo,
  unitAt,
  type Unit,
} from "../../../lib/docs-editor/blocks";
import { isClosed } from "../../../lib/docs-editor/node-views";
import { ask } from "../../../lib/docs-editor/plugins";
import { docsText as t } from "../../../lib/docs-text";
import { keysOf, useBlockMenu, type MenuRow } from "./block-menu";

const WIDTH = 52;
/** How far inside the right edge a line is looked for: past the padding of a note, before the end of the line. */
const INSET = 24;

const domOf = (view: Editor["view"], pos: number): HTMLElement | null => {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return null;
  return dom.id.startsWith("b-") ? dom : (dom.querySelector<HTMLElement>('[id^="b-"]') ?? dom);
};

export function unitById(editor: Editor, id: string): Unit | null {
  let found: Unit | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs.id === id) found = unitAt(editor.state.doc, pos);
    return !found && !node.isTextblock;
  });
  return found;
}

/** The block whose line is at this height. The deepest one, so a line inside another one can be taken alone. */
function unitAtHeight(editor: Editor, y: number): { unit: Unit; dom: HTMLElement } | null {
  const text = editor.view.dom.getBoundingClientRect();
  for (const x of [text.right - INSET, text.left + INSET]) {
    const dom = document.elementFromPoint(x, y)?.closest<HTMLElement>('[id^="b-"]');
    if (!dom || !editor.view.dom.contains(dom)) continue;
    const unit = unitById(editor, dom.id.slice(2));
    if (unit) return { unit, dom };
  }
  return null;
}

/** The first line of a block, where its handle stands and which decides whether something goes above or below it. */
function lineBox(dom: HTMLElement): { top: number; bottom: number; height: number } {
  const line = dom.matches("p, h2, h3, summary")
    ? dom
    : dom.querySelector<HTMLElement>(":scope > p, :scope > div > p, :scope > div > summary");
  const box = (line ?? dom).getBoundingClientRect();
  const height = line ? Number.parseFloat(getComputedStyle(line).lineHeight) || 24 : 40;
  return { top: box.top, bottom: box.bottom, height };
}

/** The plus and the grip at the left of a block, for a pointer. Keys and phones have their own ways to the same menu. */
export function BlockHandle({
  editor,
  frame,
  asked,
  onAsked,
}: {
  editor: Editor;
  /** The box around the text and the space at its left, which this stands in. */
  frame: RefObject<HTMLElement | null>;
  /** A block whose menu a key asked for. */
  asked: Unit | null;
  onAsked: () => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [drop, setDrop] = useState<{ left: number; top: number; width: number } | null>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const dragged = useRef(false);
  const byKey = useRef(false);
  const menu = useBlockMenu();
  const holding = open || drop !== null;
  const held = useRef(holding);
  held.current = holding;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch" || held.current || e.buttons > 0) return;
      const found = unitAtHeight(editor, e.clientY);
      if (found) setOver(found.dom.id.slice(2));
    };
    const leave = () => !held.current && setOver(null);
    const typing = () => !held.current && setOver(null);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    // Before the editor gets the key: the one that asks for the menu brings the handle back.
    el.addEventListener("keydown", typing, true);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("keydown", typing, true);
    };
  }, [editor, frame]);

  useEffect(() => {
    if (!asked) return;
    byKey.current = true;
    setOver(asked.node.attrs.id as string);
    setOpen(true);
    onAsked();
  }, [asked, onAsked]);

  const find = useCallback(() => {
    const unit = over ? unitById(editor, over) : null;
    const dom = unit ? domOf(editor.view, unit.pos) : null;
    const box = frame.current?.getBoundingClientRect();
    if (!unit || !dom || !box) return setSpot(null);
    const line = lineBox(dom);
    // The sign of a list line stands outside its box.
    const sign = unit.node.type.name === "listItem" ? 24 : 0;
    const next = {
      left: Math.max(0, dom.getBoundingClientRect().left - box.left - WIDTH - sign - 4),
      top: line.top - box.top + (Math.min(line.height, line.bottom - line.top) - 28) / 2,
    };
    setSpot((old) => (old && old.left === next.left && old.top === next.top ? old : next));
  }, [editor, frame, over]);

  useLayoutEffect(find, [find]);
  useEffect(() => {
    editor.on("transaction", find);
    return () => void editor.off("transaction", find);
  }, [editor, find]);

  if (!over || !spot || !editor.isEditable) return null;

  function plus() {
    const unit = unitById(editor, over!);
    if (!unit) return;
    const { tr } = editor.state;
    if (isBlank(tr.doc, unit)) tr.setSelection(TextSelection.create(tr.doc, unit.pos + 1));
    else addLineBelow(tr, unit);
    editor.view.dispatch(ask(tr, "/").scrollIntoView());
    editor.view.focus();
  }

  function press(e: React.PointerEvent<HTMLButtonElement>) {
    // Radix opens a menu when it is pressed. Here the press can become a drag, so it opens when it is let go.
    e.preventDefault();
    if (e.button !== 0) return;
    const from = e.clientY;
    const button = e.currentTarget;
    button.setPointerCapture(e.pointerId);
    dragged.current = false;
    let place: number | null = null;
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.abs(m.clientY - from) < 5) return;
      dragged.current = true;
      if (m.clientY < 80) window.scrollBy(0, -12);
      else if (m.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
      const found = unitAtHeight(editor, m.clientY);
      const box = frame.current?.getBoundingClientRect();
      if (!found || !box) return;
      const line = lineBox(found.dom);
      const below = m.clientY > (line.top + line.bottom) / 2;
      place = dropPlace(found.unit, below, isClosed(editor.view, found.unit.pos));
      const { left, width } = found.dom.getBoundingClientRect();
      setDrop({
        left: left - box.left,
        width,
        top: (below ? line.bottom + 1 : line.top - 3) - box.top,
      });
    };
    const end = (done: boolean) => {
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", up);
      button.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", stop, true);
      setDrop(null);
      if (!done || !dragged.current || place === null) return;
      const unit = unitById(editor, over!);
      const { tr } = editor.state;
      if (unit && moveUnitTo(tr, unit, place) !== null && tr.docChanged) editor.view.dispatch(tr);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const stop = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.stopPropagation();
      end(false);
    };
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", up);
    button.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", stop, true);
  }

  const unit = unitById(editor, over);
  const button =
    "grid h-7 w-6 place-items-center rounded-sm text-text-2 hover:bg-hover hover:text-text data-[state=open]:bg-pressed";
  return (
    <>
      <div
        data-print-hide=""
        style={{ left: spot.left, top: spot.top, width: WIDTH }}
        className="absolute z-10 flex justify-end touch:hidden"
      >
        <button
          type="button"
          tabIndex={-1}
          aria-label={t.block.add}
          title={t.block.add}
          className={button}
          onMouseDown={(e) => e.preventDefault()}
          onClick={plus}
        >
          <PlusIcon size={16} />
        </button>
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <button
              ref={grip}
              type="button"
              tabIndex={-1}
              aria-label={t.block.menu}
              title={t.block.drag}
              className={cn(button, "cursor-grab touch-none active:cursor-grabbing")}
              onPointerDown={press}
              onClick={() => !dragged.current && setOpen(true)}
            >
              <GripIcon size={16} />
            </button>
          </DropdownMenuTrigger>
          {unit ? (
            <DropdownMenuContent
              ref={(menu) => {
                if (!menu || !byKey.current) return;
                byKey.current = false;
                // Opened by a key, so the next key already chooses.
                requestAnimationFrame(() => menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
              }}
              align="start"
              side="bottom"
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                // A dialog or a side sheet that the choice opened has the focus already.
                if (document.activeElement === document.body || document.activeElement === grip.current)
                  editor.view.focus();
              }}
            >
              {menu(editor, unit).map((group, n) => {
                const rows = group.rows.map((row) => <Row key={row.key} row={row} />);
                return (
                  <Fragment key={n}>
                    {n > 0 ? <DropdownMenuSeparator /> : null}
                    {group.label ? <DropdownMenuSub label={group.label}>{rows}</DropdownMenuSub> : rows}
                  </Fragment>
                );
              })}
            </DropdownMenuContent>
          ) : null}
        </DropdownMenu>
      </div>
      {drop ? (
        <div aria-hidden="true" style={drop} className="pointer-events-none absolute z-10 h-0.5 bg-primary" />
      ) : null}
    </>
  );
}

function Row({ row }: { row: MenuRow }) {
  return (
    <DropdownMenuItem
      disabled={row.disabled}
      onSelect={row.run}
      aria-current={row.on || undefined}
      className="justify-between gap-6"
    >
      {row.label}
      {row.on ? (
        <CheckIcon size={16} />
      ) : row.keys ? (
        <kbd className="font-sans text-xs text-text-2">{keysOf(row.keys)}</kbd>
      ) : null}
    </DropdownMenuItem>
  );
}
