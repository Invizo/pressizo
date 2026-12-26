"use client";

import { BulletListIcon, EmojiIcon, NumberListIcon, RedoIcon, UndoIcon } from "@studio/ui";
import { useRef, useState } from "react";
import { plainText } from "../../lib/editor/plain";
import { continueList, insertText, toggleList } from "../../lib/editor/post-text";
import { composeText as t } from "../../lib/compose-text";
import { EditorToolbar, editorBar, editorFrame } from "../editor/editor-toolbar";
import { useTextHistory } from "../editor/use-text-history";

type Props = {
  id: string;
  value: string;
  onChange: (text: string) => void;
  rows?: number;
  /** Names the toolbar, so two editors on one page can be told apart. */
  toolbarLabel: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
};

/**
 * The text editor of a social post. Networks take plain text only, so the text area is the editor and every
 * button writes characters people will see in the post. Anything pasted is reduced to its text. The preview and
 * the limit checks read the same string, so what is shown is what is posted.
 */
export function PlainTextField({ id, value, onChange, rows = 6, toolbarLabel, ...rest }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const history = useTextHistory(area, value, onChange);
  const { apply, selection } = history;
  const [emoji, setEmoji] = useState(false);

  function onAction(action: string) {
    const [s, e] = selection();
    if (action === "ul") apply(toggleList(value, s, e, "bullet"));
    else if (action === "ol") apply(toggleList(value, s, e, "number"));
    else if (action === "emoji") setEmoji((open) => !open);
    else if (action === "undo") history.undo();
    else if (action === "redo") history.redo();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (history.onUndoKey(e)) return;
    if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    const [s, end] = selection();
    const next = s === end ? continueList(value, s) : null;
    if (next) {
      e.preventDefault();
      apply(next);
    }
  }

  return (
    <div className={editorFrame}>
      <div className={editorBar}>
        <EditorToolbar
          label={toolbarLabel}
          onAction={onAction}
          items={[
            { id: "ul", label: t.editor.bullets, face: <BulletListIcon size={18} /> },
            { id: "ol", label: t.editor.numbers, face: <NumberListIcon size={18} /> },
            { id: "emoji", label: t.editor.emoji, face: <EmojiIcon size={18} />, expanded: emoji },
            {
              id: "undo",
              label: t.editor.undo,
              face: <UndoIcon size={18} />,
              disabled: !history.canUndo,
            },
            {
              id: "redo",
              label: t.editor.redo,
              face: <RedoIcon size={18} />,
              disabled: !history.canRedo,
            },
          ]}
        />
        {emoji ? (
          <div
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setEmoji(false);
              area.current?.focus();
            }}
          >
            <EditorToolbar
              label={t.editor.emojiList}
              className="mt-1 border-t border-border pt-1"
              onAction={(face) => apply(insertText(value, ...selection(), face))}
              items={t.editor.emojis.map(([face, label]) => ({ id: face, label, face }))}
            />
          </div>
        ) : null}
      </div>
      <textarea
        id={id}
        ref={area}
        rows={rows}
        value={value}
        {...rest}
        className="block min-h-20 w-full resize-y rounded-b-md bg-transparent px-3 py-2 text-sm leading-6 text-text focus-visible:-outline-offset-2 aria-[invalid=true]:outline-crit touch:text-base"
        onChange={(e) => onChange(plainText(e.target.value))}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const clean = plainText(e.clipboardData.getData("text/plain"));
          apply(insertText(el.value, el.selectionStart, el.selectionEnd, clean));
        }}
      />
    </div>
  );
}
