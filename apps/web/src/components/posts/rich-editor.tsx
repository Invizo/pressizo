"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { applyFormat, type FormatKind } from "@studio/core/blog/format";
import type { MediaView } from "@studio/core/media/http";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { blogExtensions } from "../../lib/editor/extensions";
import { insertTable, runTableAction, tableState, type TableAction } from "../../lib/editor/table";
import { checkBody, normalizeBody, type BodyCheck } from "../../lib/editor/roundtrip";
import { unsupportedPart } from "../../lib/editor/unsupported-part";
import type { SiteView } from "@studio/core/site/profile";
import { editorText as t } from "../../lib/editor-text";
import { imageAddress, previewMap } from "../../lib/post-images";
import { LinkPanel } from "../editor/link-panel";
import { ImageDialog } from "./image-dialog";
import { ModeSwitch } from "./mode-switch";
import { isTableAction, RichToolbar, type RichAction } from "./rich-toolbar";
import { Toolbar } from "./toolbar";

export type BodyEditorHandle = {
  /** Plain text of the current selection ("" when nothing is selected). */
  getSelectedText: () => string;
  /** Replaces the selection with Markdown (or inserts at the cursor when nothing is selected). */
  replaceSelection: (markdown: string) => void;
  /** Replaces the whole body with Markdown. */
  replaceAll: (markdown: string) => void;
  /** Plain text of the whole body and the selection as offsets into it (start === end: nothing selected). */
  snapshot: () => { text: string; start: number; end: number };
  focus: () => void;
};

type Props = {
  /** The body as Markdown. Never includes front matter. */
  value: string;
  /** Called only when the member changes the text, never when a post is merely opened. */
  onChange: (markdown: string) => void;
  readOnly: boolean;
  /** How the site addresses images; null while it is not set up. */
  site: SiteView | null;
  app: string;
  csrfToken: string;
  images: MediaView[];
  onImagesChange: (images: MediaView[]) => void;
  /** Rendered under the editing area (after the text, so the toolbar stays right before it for Shift+Tab). The AI writing help uses this slot. */
  toolbarExtra?: ReactNode;
  /** Said about the text on the right below it, such as its length. */
  stats?: ReactNode;
};

/** The words for what keeps a body out of the visual editor, or null when nothing in it can be named. */
function partOf(check: BodyCheck, body: string): string | null {
  if (!check.ok && check.reason === "remote_image") return t.rich.parts.remoteImage;
  const part = unsupportedPart(body);
  return part && t.rich.parts[part];
}

/**
 * The post body editor. Opens visually when the stored Markdown survives a round trip, otherwise in
 * Markdown mode with a note. Both modes edit the same Markdown string.
 */
export const BodyEditor = forwardRef<BodyEditorHandle, Props>(function BodyEditor(
  { value, onChange, readOnly, site, app, csrfToken, images, onImagesChange, toolbarExtra, stats },
  ref,
) {
  const initial = useMemo(() => checkBody(value), []);
  const [mode, setMode] = useState<"visual" | "markdown">(initial.ok ? "visual" : "markdown");
  const [note, setNote] = useState<string | null>(
    initial.ok ? null : t.rich.markdownReason(partOf(initial, value)),
  );
  const [imageOpen, setImageOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const exitStop = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const previews = useMemo(() => previewMap(site, app, images), [site, app, images]);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const valueRef = useRef(value);
  valueRef.current = value;
  const previewsRef = useRef(previews);
  previewsRef.current = previews;

  const editor = useEditor({
    extensions: blogExtensions({ resolveImage: (src) => previewsRef.current[src] ?? src }),
    // Text the visual editor cannot hold is never loaded into it, so it cannot be rewritten by accident.
    content: initial.ok ? value : "",
    contentType: "markdown",
    editable: !readOnly,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t.rich.regionLabel,
        "aria-describedby": "post-body-leave",
        "data-text": "",
        // The caret and the line under the toolbar show the focus: a ring around a whole page of text says nothing.
        class: "post-preview-body min-h-64 outline-none",
        spellcheck: "true",
      },
      handleKeyDown: (_view, e) => {
        if (e.key === "F10" && e.altKey) {
          // Shift+Tab inside a list lifts the item, so there is a direct way to the toolbar too.
          container.current
            ?.querySelector<HTMLButtonElement>('[role="toolbar"] button[tabindex="0"]')
            ?.focus();
          return true;
        }
        if (e.key === "Escape") {
          exitStop.current?.focus();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (files.some((f) => f.type.startsWith("image/"))) {
          setNotice(t.rich.remoteImagePaste);
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        if ((event.dataTransfer?.files?.length ?? 0) > 0) {
          setNotice(t.rich.imageDropped);
          return true;
        }
        return false;
      },
      transformPastedHTML: (html) => {
        const cleaned = html.replace(/<img\b(?![^>]*\ssrc=["']\/(?!\/))[^>]*>/gi, "");
        if (cleaned !== html) setNotice(t.rich.remoteImagePaste);
        return cleaned;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (modeRef.current !== "visual") return;
      const md = ed.getMarkdown();
      // Loading the text can fire an update; only a real change is reported.
      if (normalizeBody(md) === normalizeBody(valueRef.current)) return;
      onChange(md);
    },
  });

  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [editor, readOnly]);

  const insertImage = useCallback(
    (src: string, alt: string) => {
      editor?.chain().focus().setImage({ src, alt }).run();
    },
    [editor],
  );

  useImperativeHandle(
    ref,
    () => ({
      getSelectedText: () => {
        if (mode === "markdown") {
          const ta = textarea.current;
          return ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : "";
        }
        if (!editor) return "";
        const { from, to } = editor.state.selection;
        return editor.state.doc.textBetween(from, to, "\n");
      },
      replaceSelection: (md: string) => {
        if (mode === "markdown") {
          const ta = textarea.current;
          if (!ta) return;
          const s = ta.selectionStart;
          const e = ta.selectionEnd;
          const next = ta.value.slice(0, s) + md + ta.value.slice(e);
          onChange(next);
          return;
        }
        editor?.chain().focus().insertContent(md, { contentType: "markdown" }).run();
      },
      replaceAll: (md: string) => {
        if (mode === "markdown") {
          onChange(md);
          return;
        }
        editor?.commands.setContent(md, { contentType: "markdown", emitUpdate: true });
      },
      snapshot: () => {
        if (mode === "markdown") {
          const ta = textarea.current;
          return ta
            ? { text: ta.value, start: ta.selectionStart, end: ta.selectionEnd }
            : { text: valueRef.current, start: 0, end: 0 };
        }
        if (!editor) return { text: "", start: 0, end: 0 };
        const { from, to } = editor.state.selection;
        const doc = editor.state.doc;
        const before = (pos: number) => doc.textBetween(0, pos, "\n\n", "\n").length;
        return {
          text: doc.textBetween(0, doc.content.size, "\n\n", "\n"),
          start: before(from),
          end: before(to),
        };
      },
      focus: () => {
        if (mode === "markdown") textarea.current?.focus();
        else editor?.commands.focus();
      },
    }),
    [editor, mode, onChange],
  );

  function switchTo(next: "visual" | "markdown") {
    if (next === mode) return;
    if (next === "visual") {
      const check = checkBody(value);
      if (!check.ok) {
        setNote(t.rich.cannotSwitch(partOf(check, value)));
        return;
      }
      if (editor && normalizeBody(editor.getMarkdown()) !== normalizeBody(value)) {
        editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
      }
    }
    setNote(null);
    setMode(next);
  }

  function action(a: RichAction | TableAction) {
    if (!editor) return;
    if (isTableAction(a)) return runTableAction(editor, a);
    const chain = editor.chain().focus();
    switch (a) {
      case "h2":
        chain.toggleHeading({ level: 2 }).run();
        break;
      case "h3":
        chain.toggleHeading({ level: 3 }).run();
        break;
      case "bold":
        chain.toggleBold().run();
        break;
      case "italic":
        chain.toggleItalic().run();
        break;
      case "ul":
        chain.toggleBulletList().run();
        break;
      case "ol":
        chain.toggleOrderedList().run();
        break;
      case "quote":
        chain.toggleBlockquote().run();
        break;
      case "code":
        ((editor.state.selection.empty && !tableState(editor)) || editor.isActive("codeBlock")
          ? chain.toggleCodeBlock()
          : chain.toggleCode()
        ).run();
        break;
      case "link":
        setLinkOpen(true);
        break;
      case "image":
        setImageOpen(true);
        break;
      case "table":
        insertTable(editor);
        editor.commands.focus();
        break;
    }
  }

  function markdownFormat(kind: FormatKind) {
    const ta = textarea.current;
    if (!ta) return;
    const { selectionStart: start, selectionEnd: end } = ta;
    if (kind === "image") {
      selection.current = { start, end };
      setImageOpen(true);
      return;
    }
    const next = applyFormat(value, start, end, kind);
    onChange(next.text);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(next.start, next.end);
    });
  }

  return (
    <div ref={container} className="group/body grid gap-4" data-testid="body-editor" data-mode={mode}>
      {/* Stays in reach while a long text scrolls beside its settings. */}
      <div className="z-10 grid gap-2 border-b border-border bg-surface py-2 group-has-[[data-text]:focus]/body:border-focus @3xl:sticky @3xl:top-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ModeSwitch
            label={t.rich.modeLabel}
            options={[
              ["visual", t.rich.visual],
              ["markdown", t.rich.markdown],
            ]}
            value={mode}
            onChange={switchTo}
          />
          {readOnly ? null : mode === "visual" ? (
            <RichToolbar editor={editor} disabled={readOnly} onAction={action} />
          ) : (
            <Toolbar onFormat={markdownFormat} disabled={false} />
          )}
        </div>
        {mode === "visual" && !readOnly && linkOpen && editor ? (
          <LinkPanel editor={editor} options onClose={() => setLinkOpen(false)} />
        ) : null}
      </div>

      {note ? (
        <p role="status" className="text-sm text-text-2" data-testid="mode-note">
          {note}
        </p>
      ) : null}

      {mode === "visual" ? (
        <>
          <EditorContent editor={editor} />
          <div ref={exitStop} tabIndex={-1} className="sr-only" aria-hidden="true" />
          {notice ? (
            <p role="alert" className="text-sm text-crit" data-testid="editor-notice">
              {notice}
            </p>
          ) : null}
          {readOnly ? null : (
            // Only of use to someone typing, so it shows while the text has the focus. Its space is always kept.
            <p
              id="post-body-leave"
              className="invisible text-xs text-text-2 group-has-[[data-text]:focus]/body:visible"
            >
              {t.rich.leaveHint}
            </p>
          )}
        </>
      ) : (
        <>
          <label className="sr-only" htmlFor="post-body">
            {t.bodyLabel}
          </label>
          <textarea
            id="post-body"
            ref={textarea}
            data-text=""
            value={value}
            readOnly={readOnly}
            spellCheck
            rows={12}
            className="min-h-64 w-full resize-y bg-transparent font-mono text-sm leading-6 outline-none [field-sizing:content] touch:text-base"
            aria-describedby="post-body-help"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && (e.key === "b" || e.key === "i") && !readOnly) {
                e.preventDefault();
                markdownFormat(e.key === "b" ? "bold" : "italic");
              }
            }}
          />
          <p id="post-body-help" className="sr-only">
            {t.bodyHelp}
          </p>
        </>
      )}
      <div className="grid gap-x-6 gap-y-2 @xl:grid-cols-[minmax(0,1fr)_auto]">
        {readOnly ? <span /> : (toolbarExtra ?? <span />)}
        {stats ? (
          <p className="flex min-h-8 flex-wrap items-center gap-x-4 self-start text-xs text-text-2">
            {stats}
          </p>
        ) : null}
      </div>

      <ImageDialog
        site={site}
        open={imageOpen}
        onOpenChange={setImageOpen}
        app={app}
        csrfToken={csrfToken}
        images={images}
        onImagesChange={onImagesChange}
        onInsert={({ markdown, image, alt }) => {
          setImageOpen(false);
          if (mode === "visual") insertImage(imageAddress(site, app, image), alt);
          else {
            const { start, end } = selection.current;
            const next = applyFormat(value, start, end, "image", markdown);
            onChange(next.text);
          }
        }}
      />
    </div>
  );
});
