"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { applyFormat, type FormatKind } from "@studio/core/blog/format";
import type { MediaView } from "@studio/core/media/http";
import { Textarea, buttonClasses } from "@studio/ui";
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
import { checkBody, normalizeBody } from "../../lib/editor/roundtrip";
import type { SiteView } from "@studio/core/site/profile";
import { editorText as t } from "../../lib/editor-text";
import { imageAddress, previewMap } from "../../lib/post-images";
import { editorBar, editorFrame } from "../editor/editor-toolbar";
import { LinkPanel } from "../editor/link-panel";
import { ImageDialog } from "./image-dialog";
import { RichToolbar, type RichAction } from "./rich-toolbar";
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
};

/**
 * The post body editor. Opens visually when the stored Markdown survives a round trip, otherwise in
 * Markdown mode with a note. Both modes edit the same Markdown string.
 */
export const BodyEditor = forwardRef<BodyEditorHandle, Props>(function BodyEditor(
  { value, onChange, readOnly, site, app, csrfToken, images, onImagesChange, toolbarExtra },
  ref,
) {
  const initial = useMemo(() => checkBody(value), []);
  const [mode, setMode] = useState<"visual" | "markdown">(initial.ok ? "visual" : "markdown");
  const [note, setNote] = useState<string | null>(
    initial.ok
      ? null
      : initial.reason === "remote_image"
        ? t.rich.markdownRemoteImage
        : t.rich.markdownReason,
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
        class: "post-preview-body min-h-[22rem] outline-none",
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
        setNote(t.rich.cannotSwitch);
        return;
      }
      if (editor && normalizeBody(editor.getMarkdown()) !== normalizeBody(value)) {
        editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
      }
    }
    setNote(null);
    setMode(next);
  }

  function action(a: RichAction) {
    if (!editor) return;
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
        (editor.state.selection.empty || editor.isActive("codeBlock")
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

  const modeButton = (which: "visual" | "markdown", label: string) => (
    <button
      type="button"
      aria-pressed={mode === which}
      onClick={() => switchTo(which)}
      className={buttonClasses(mode === which ? "primary" : "default")}
    >
      {label}
    </button>
  );

  return (
    <div ref={container} className="grid gap-2" data-testid="body-editor" data-mode={mode}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-sm font-medium" htmlFor={mode === "markdown" ? "post-body" : undefined}>
          {t.bodyLabel}
        </label>
        <div role="group" aria-label={t.rich.modeLabel} className="flex gap-1">
          {modeButton("visual", t.rich.visual)}
          {modeButton("markdown", t.rich.markdown)}
        </div>
      </div>

      {note ? (
        <p
          role="status"
          className="rounded-md border border-border bg-hover p-2 text-sm"
          data-testid="mode-note"
        >
          {note}
        </p>
      ) : null}

      {mode === "visual" ? (
        <>
          <div className={`${editorFrame} focus-within:border-text-2 ${readOnly ? "opacity-90" : ""}`}>
            {!readOnly ? (
              <div className={editorBar}>
                <RichToolbar editor={editor} disabled={readOnly} onAction={action} />
                {linkOpen && editor ? (
                  <div className="p-2">
                    <LinkPanel editor={editor} onClose={() => setLinkOpen(false)} />
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="rounded-md p-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-focus">
              <EditorContent editor={editor} />
            </div>
          </div>
          <div ref={exitStop} tabIndex={-1} className="sr-only" aria-hidden="true" />
          {!readOnly ? toolbarExtra : null}
          {notice ? (
            <p role="alert" className="text-sm text-crit" data-testid="editor-notice">
              {notice}
            </p>
          ) : null}
          {!readOnly ? <p className="text-xs text-text-2">{t.rich.leaveHint}</p> : null}
        </>
      ) : (
        <>
          {!readOnly ? <Toolbar onFormat={markdownFormat} disabled={false} /> : null}
          <Textarea
            id="post-body"
            ref={textarea}
            value={value}
            readOnly={readOnly}
            spellCheck
            rows={22}
            className="font-mono text-sm leading-6"
            aria-describedby="post-body-help"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && (e.key === "b" || e.key === "i") && !readOnly) {
                e.preventDefault();
                markdownFormat(e.key === "b" ? "bold" : "italic");
              }
            }}
          />
          <p id="post-body-help" className="text-xs text-text-2">
            {t.bodyHelp}
          </p>
          {!readOnly ? toolbarExtra : null}
        </>
      )}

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
