"use client";

import { isDocAddress } from "@studio/core/docs/schema";
import {
  Button,
  ChevronDownIcon,
  cn,
  CommentIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  LinkIcon,
} from "@studio/ui";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { useEditorState } from "@tiptap/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { currentUnit, kindOf, TEXT_KINDS, turnInto } from "../../../lib/docs-editor/blocks";
import { docsText as t } from "../../../lib/docs-text";
import { useEditorUse } from "./editor-use";
import { Placed, useTouch, type Box } from "./placed";

const m = t.marks;
const BUTTONS = [
  ["bold", m.bold, "font-strong"],
  ["italic", m.italic, "italic"],
  ["strike", m.strike, "line-through"],
] as const;

export const toggleMark = (editor: Editor, mark: "bold" | "italic" | "strike") =>
  editor.chain().focus().toggleMark(mark).run();

const button =
  "grid h-8 min-w-8 place-items-center rounded-md px-2 text-sm hover:bg-hover aria-pressed:bg-pressed touch:h-tap touch:min-w-tap";

/** The bar over marked words, the field for an address, and what a link offers while the caret is in it. */
export function MarksBar({
  editor,
  linking,
  onLinking,
}: {
  editor: Editor;
  linking: boolean;
  onLinking: (on: boolean) => void;
}) {
  const use = useEditorUse();
  const touch = useTouch();
  const [pressed, setPressed] = useState(false);
  const now = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { selection } = e.state;
      const unit = currentUnit(e.state);
      return {
        focused: e.isFocused,
        editable: e.isEditable,
        marked: selection instanceof TextSelection && !selection.empty,
        from: selection.from,
        to: selection.to,
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        strike: e.isActive("strike"),
        href: (e.getAttributes("link").href as string | undefined) ?? null,
        kind: unit ? kindOf(e.state.doc, unit) : null,
      };
    },
  });

  // While the pointer still marks words the bar would stand in its way.
  useEffect(() => {
    const { dom } = editor.view;
    const down = () => setPressed(true);
    const up = () => setPressed(false);
    dom.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      dom.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [editor]);

  const at = useCallback((): Box => {
    const { view } = editor;
    const size = view.state.doc.content.size;
    const start = view.coordsAtPos(Math.min(now.from, size));
    const end = view.coordsAtPos(Math.min(now.to, size), -1);
    return {
      left: end.top > start.top ? view.dom.getBoundingClientRect().left : start.left,
      right: end.right,
      top: start.top,
      bottom: end.bottom,
    };
  }, [editor, now.from, now.to]);

  if (linking) return <LinkForm editor={editor} at={at} href={now.href} onClose={() => onLinking(false)} />;
  if (pressed || !now.focused) return null;
  if (now.href !== null && !now.marked)
    return (
      <Placed at={at} className="flex max-w-[min(24rem,calc(100vw-1rem))] items-center gap-1 p-1 text-sm">
        <span className="truncate px-2 text-text-2">{now.href}</span>
        <button
          type="button"
          className={cn(button, "font-medium text-link")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => use.go(now.href!, e.metaKey || e.ctrlKey)}
        >
          {m.open}
        </button>
        {now.editable ? (
          <button
            type="button"
            className={cn(button, "font-medium text-link")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onLinking(true)}
          >
            {m.change}
          </button>
        ) : null}
      </Placed>
    );
  if (!now.marked || !now.editable || touch) return null;

  return (
    <Placed
      at={at}
      prefer="above"
      role="toolbar"
      aria-label={m.label}
      className="flex items-center gap-0.5 p-1"
      onMouseDown={(e) => e.preventDefault()}
    >
      {BUTTONS.map(([mark, label, look]) => (
        <button
          key={mark}
          type="button"
          aria-label={label}
          title={label}
          aria-pressed={now[mark]}
          className={cn(button, look)}
          onClick={() => toggleMark(editor, mark)}
        >
          {label[0]}
        </button>
      ))}
      <button
        type="button"
        aria-label={m.link}
        title={m.link}
        aria-pressed={now.href !== null}
        className={button}
        onClick={() => onLinking(true)}
      >
        <LinkIcon size={16} />
      </button>
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      {now.kind ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${m.turn}: ${t.kinds[now.kind]}`}
              className={cn(button, "grid-flow-col gap-1")}
            >
              {t.kinds[now.kind]}
              <ChevronDownIcon size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => (e.preventDefault(), editor.view.focus())}
          >
            {TEXT_KINDS.map((kind) => (
              <DropdownMenuItem
                key={kind}
                disabled={kind === now.kind}
                onSelect={() => {
                  const unit = currentUnit(editor.state);
                  const { tr } = editor.state;
                  if (unit) turnInto(tr, unit, kind);
                  if (tr.docChanged) editor.view.dispatch(tr);
                }}
              >
                {t.kinds[kind]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <button
        type="button"
        className={cn(button, "grid-flow-col gap-1.5")}
        onClick={() => {
          const unit = currentUnit(editor.state);
          if (unit) use.comment(editor, unit);
        }}
      >
        <CommentIcon size={16} />
        {m.comment}
      </button>
    </Placed>
  );
}

function LinkForm({
  editor,
  at,
  href,
  onClose,
}: {
  editor: Editor;
  at: () => Box;
  href: string | null;
  onClose: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(href ?? "");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function done() {
    onClose();
    editor.view.focus();
  }

  function apply() {
    const typed = value.trim();
    // Somebody who writes "example.com" means the website.
    const address = /^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/.test(typed) ? `https://${typed}` : typed;
    if (!isDocAddress(address)) return setWrong(true);
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && href === null)
      chain
        .insertContent({ type: "text", text: address, marks: [{ type: "link", attrs: { href: address } }] })
        .run();
    else chain.extendMarkRange("link").setMark("link", { href: address }).run();
    done();
  }

  return (
    <Placed at={at} className="w-[min(22rem,calc(100vw-1rem))] p-3">
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          done();
        }}
      >
        <label htmlFor={id} className="text-sm font-medium">
          {m.address}
        </label>
        <Input
          id={id}
          ref={field}
          value={value}
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={wrong || undefined}
          aria-describedby={`${id}-help`}
          onChange={(e) => {
            setValue(e.target.value);
            setWrong(false);
          }}
        />
        <p
          id={`${id}-help`}
          role={wrong ? "alert" : undefined}
          className={cn("text-xs", wrong ? "text-crit" : "text-text-2")}
        >
          {wrong ? m.addressWrong : m.addressHelp}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary">
            {m.apply}
          </Button>
          {href !== null ? (
            <Button
              onClick={() => {
                editor.chain().focus().extendMarkRange("link").unsetMark("link").run();
                done();
              }}
            >
              {m.remove}
            </Button>
          ) : null}
          <Button onClick={done}>{t.cancel}</Button>
        </div>
      </form>
    </Placed>
  );
}
