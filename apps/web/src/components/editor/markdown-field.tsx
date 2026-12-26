"use client";

import {
  BulletListIcon,
  CodeIcon,
  LinkIcon,
  NumberListIcon,
  QuoteIcon,
  RedoIcon,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TaskListIcon,
  UndoIcon,
} from "@studio/ui";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { editorText as t } from "../../lib/editor-text";
import {
  applyMarkdown,
  continueMarkdownList,
  pasteAddress,
  shortcutAction,
  shortcutLabel,
  type MarkdownAction,
} from "../../lib/editor/markdown-edit";
import type { Snap } from "../../lib/editor/post-text";
import { markdownFieldText } from "../../lib/markdown-field-text";
import { EditorToolbar, editorBar, editorFrame } from "./editor-toolbar";
import { useTextHistory } from "./use-text-history";

const ACTIONS: { id: MarkdownAction; label: string; face: ReactNode }[] = [
  { id: "h2", label: t.toolbar.h2.label, face: "H2" },
  { id: "h3", label: t.toolbar.h3.label, face: "H3" },
  { id: "bold", label: t.toolbar.bold.label, face: <strong>B</strong> },
  { id: "italic", label: t.toolbar.italic.label, face: <em>I</em> },
  { id: "quote", label: t.toolbar.quote.label, face: <QuoteIcon size={18} /> },
  { id: "code", label: t.toolbar.code.label, face: <CodeIcon size={18} /> },
  { id: "link", label: t.toolbar.link.label, face: <LinkIcon size={18} /> },
  { id: "ul", label: t.toolbar.ul.label, face: <BulletListIcon size={18} /> },
  { id: "ol", label: t.toolbar.ol.label, face: <NumberListIcon size={18} /> },
  { id: "task", label: markdownFieldText.task, face: <TaskListIcon size={18} /> },
];

const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
const never = () => () => {};

type View = "write" | "preview";
type Props = {
  /** Given by the `Field` around it, like the two below. */
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  value: string;
  onChange: (markdown: string) => void;
  /** Markdown to HTML for the preview. It must be safe to put on the page: the text is not cleaned again. */
  render: (markdown: string) => string;
  maxLength?: number;
};

/**
 * A text area for Markdown with Write and Preview, formatting buttons and the shortcuts of GitHub's editor. The text
 * stays exactly what was typed; a button only writes the marks.
 */
export function MarkdownField({ id, value, onChange, render, maxLength, ...described }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("write");
  const takeFocus = useRef(false);
  const mac = useSyncExternalStore(never, onMac, () => false);
  const text = useTextHistory(area, value, onChange);
  const html = useMemo(() => (view === "preview" ? render(value) : ""), [view, value, render]);

  // The shortcut hides the part that had the focus, so the other part takes it.
  useLayoutEffect(() => {
    if (!takeFocus.current) return;
    takeFocus.current = false;
    (view === "write" ? area : panel).current?.focus();
  }, [view]);

  function apply(next: Snap) {
    if (maxLength && next.text.length > maxLength && next.text.length > value.length) return;
    text.apply(next);
  }

  function onAction(action: string) {
    if (action === "undo") text.undo();
    else if (action === "redo") text.redo();
    else apply(applyMarkdown(value, ...text.selection(), action as MarkdownAction));
  }

  function onShortcut(e: React.KeyboardEvent) {
    const action = shortcutAction(e.nativeEvent, mac);
    if (!action || (action !== "preview" && e.target !== area.current)) return;
    // Command and K would also open the page search.
    e.preventDefault();
    e.stopPropagation();
    if (action !== "preview") return onAction(action);
    takeFocus.current = true;
    setView(view === "write" ? "preview" : "write");
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (text.onUndoKey(e)) return;
    if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing)
      return;
    const [start, end] = text.selection();
    const next = start === end ? continueMarkdownList(value, start) : null;
    if (!next) return;
    e.preventDefault();
    apply(next);
  }

  return (
    <Tabs
      value={view}
      onValueChange={(v) => setView(v as View)}
      className={editorFrame}
      onKeyDown={onShortcut}
    >
      <div className={`${editorBar} flex flex-wrap items-center justify-between gap-1`}>
        <TabsList aria-label={t.viewLabel} className="border-b-0! p-0!">
          <TabsTrigger value="write">{t.write}</TabsTrigger>
          <TabsTrigger value="preview">{t.preview}</TabsTrigger>
        </TabsList>
        {view === "write" ? (
          <EditorToolbar
            label={t.toolbarLabel}
            onAction={onAction}
            items={[
              ...ACTIONS.map((a) => ({ ...a, shortcut: shortcutLabel(a.id, mac) })),
              {
                id: "undo",
                label: markdownFieldText.undo,
                face: <UndoIcon size={18} />,
                disabled: !text.canUndo,
              },
              {
                id: "redo",
                label: markdownFieldText.redo,
                face: <RedoIcon size={18} />,
                disabled: !text.canRedo,
              },
            ]}
          />
        ) : null}
      </div>
      {/* Both parts stay on the page, so Write comes back with its caret and undo steps. */}
      <TabsContent value="write" forceMount tabIndex={-1} className="pt-0! data-[state=inactive]:hidden">
        <textarea
          id={id}
          ref={area}
          rows={12}
          value={value}
          maxLength={maxLength}
          {...described}
          className="block min-h-20 w-full resize-y rounded-b-md bg-transparent px-3 py-2 font-mono text-sm leading-6 text-text focus-visible:-outline-offset-2 aria-[invalid=true]:outline-crit touch:text-base"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const next = pasteAddress(value, ...text.selection(), e.clipboardData.getData("text/plain"));
            if (!next) return;
            e.preventDefault();
            apply(next);
          }}
        />
      </TabsContent>
      <TabsContent
        value="preview"
        ref={panel}
        forceMount
        className="min-h-76 rounded-b-md px-3 pt-2! pb-2 focus-visible:-outline-offset-2 data-[state=inactive]:hidden"
      >
        {value.trim() ? (
          <div className="idea-text skill-text max-w-[75ch]" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="text-sm text-text-2">{t.previewEmpty}</p>
        )}
      </TabsContent>
    </Tabs>
  );
}
