"use client";

import { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { blogExtensions, ideaExtensions } from "../../lib/editor/extensions";
import { normalizeBody } from "../../lib/editor/roundtrip";
import { insertTable, runTableAction, type TableAction } from "../../lib/editor/table";
import { planText as t } from "../../lib/plan-text";
import { editorBar, editorFrame } from "../editor/editor-toolbar";
import { LinkPanel } from "../editor/link-panel";
import { isTableAction, RichToolbar, type RichAction } from "../posts/rich-toolbar";

/** The text fills its half of the frame, so its own focus outline marks that half. */
const EDITABLE = "rounded-md p-3 focus-visible:-outline-offset-2";

/** An idea holds less than a blog post: no headings and no code. Images are added in the blog editor. */
const HOLDS = {
  idea: {
    extensions: ideaExtensions,
    actions: ["bold", "italic", "link", "ul", "ol", "quote"] satisfies RichAction[],
    className: `idea-text min-h-30 ${EDITABLE}`,
  },
  post: {
    extensions: () => blogExtensions(),
    actions: [
      "h2",
      "h3",
      "bold",
      "italic",
      "link",
      "ul",
      "ol",
      "quote",
      "code",
      "table",
    ] satisfies RichAction[],
    className: `post-preview-body min-h-66 ${EDITABLE}`,
  },
} as const;
type Holds = keyof typeof HOLDS;

/**
 * How a saved idea goes into the editor: as Markdown when the editor writes back the same text, otherwise as the
 * characters it holds. An old idea like "## launch" is then shown and kept as typed, never silently changed.
 */
export function ideaContent(text: string, holds: Holds = "idea") {
  const probe = new Editor({ extensions: HOLDS[holds].extensions(), content: text, contentType: "markdown" });
  const same = normalizeBody(probe.getMarkdown()) === normalizeBody(text);
  probe.destroy();
  if (same) return { content: text, contentType: "markdown" as const };
  const paragraphs = text.split(/\n{2,}/).map((block) => ({
    type: "paragraph",
    content: block
      .split("\n")
      .flatMap((line, i) => [
        ...(i > 0 ? [{ type: "hardBreak" }] : []),
        ...(line ? [{ type: "text", text: line }] : []),
      ]),
  }));
  return { content: { type: "doc", content: paragraphs }, contentType: "json" as const };
}

export type IdeaEditorHandle = { focus: () => void };

type Props = {
  id: string;
  label: string;
  help?: string;
  /** Markdown. Setting it to something else from outside (after a save) replaces what the editor shows. */
  value: string;
  onChange: (markdown: string) => void;
  /** What the text is: an idea, or a drafted blog post. */
  holds?: Holds;
  toolbarLabel?: string;
};

/** The text editor of the content plan. Saves Markdown. */
export const IdeaEditor = forwardRef<IdeaEditorHandle, Props>(function IdeaEditor(
  { id, label, help, value, onChange, holds = "idea", toolbarLabel = t.toolbarLabel },
  ref,
) {
  const [linkOpen, setLinkOpen] = useState(false);
  const exitStop = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const wantsFocus = useRef(false);
  const written = useRef(value);
  const report = useRef(onChange);
  report.current = onChange;

  const editor = useEditor({
    extensions: HOLDS[holds].extensions(),
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": `${id}-label`,
        "aria-describedby": `${id}-help`,
        class: HOLDS[holds].className,
        spellcheck: "true",
      },
      handleKeyDown: (_view, e) => {
        if (e.key === "F10" && e.altKey) {
          bar.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
          return true;
        }
        if (e.key === "Escape") {
          exitStop.current?.focus();
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor: ed }) => {
      const { content, contentType } = ideaContent(value, holds);
      ed.commands.setContent(content, { contentType, emitUpdate: false });
      // The panel can ask for the focus before the editor exists.
      if (wantsFocus.current) {
        wantsFocus.current = false;
        ed.commands.focus("end");
      }
    },
    onUpdate: ({ editor: ed }) => {
      written.current = ed.isEmpty ? "" : ed.getMarkdown();
      report.current(written.current);
    },
  });

  useEffect(() => {
    if (!editor || value === written.current) return;
    written.current = value;
    const { content, contentType } = ideaContent(value, holds);
    editor.commands.setContent(content, { contentType, emitUpdate: false });
  }, [editor, value, holds]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        if (editor) editor.commands.focus("end");
        else wantsFocus.current = true;
      },
    }),
    [editor],
  );

  function action(a: RichAction | TableAction) {
    if (!editor) return;
    if (isTableAction(a)) return runTableAction(editor, a);
    const chain = editor.chain().focus();
    if (a === "h2") chain.toggleHeading({ level: 2 }).run();
    else if (a === "h3") chain.toggleHeading({ level: 3 }).run();
    else if (a === "code") chain.toggleCode().run();
    else if (a === "bold") chain.toggleBold().run();
    else if (a === "italic") chain.toggleItalic().run();
    else if (a === "ul") chain.toggleBulletList().run();
    else if (a === "ol") chain.toggleOrderedList().run();
    else if (a === "quote") chain.toggleBlockquote().run();
    else if (a === "link") setLinkOpen(true);
    else if (a === "table") {
      insertTable(editor);
      editor.commands.focus();
    }
  }

  return (
    <div className="grid gap-1" data-editor>
      {/* A label cannot point at an editable region, so it names it and a click moves the focus there. */}
      <span id={`${id}-label`} className="w-fit text-sm text-text" onClick={() => editor?.commands.focus()}>
        {label}
      </span>
      <div className={`${editorFrame} focus-within:border-text-2`}>
        <div ref={bar} className={editorBar}>
          <RichToolbar
            editor={editor}
            disabled={false}
            onAction={action}
            actions={[...HOLDS[holds].actions]}
            label={toolbarLabel}
          />
          {linkOpen && editor ? (
            <div className="p-2">
              <LinkPanel editor={editor} options={holds === "post"} onClose={() => setLinkOpen(false)} />
            </div>
          ) : null}
        </div>
        <EditorContent editor={editor} className="min-h-30" />
      </div>
      <div ref={exitStop} tabIndex={-1} className="sr-only" aria-hidden="true" data-editor-exit />
      <p id={`${id}-help`} className="text-xs text-text-2">
        {help}
        <span className="sr-only"> {t.leaveHint}</span>
      </p>
    </div>
  );
});
