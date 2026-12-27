"use client";

import type { FormatKind } from "@studio/core/blog/format";
import { editorText as t } from "../../lib/editor-text";
import { EditorToolbar } from "../editor/editor-toolbar";
import { FACE, ORDER } from "./rich-toolbar";

/** The formatting buttons in Markdown mode: the visual editor's, without an on or off state. */
export function Toolbar({ onFormat, disabled }: { onFormat: (kind: FormatKind) => void; disabled: boolean }) {
  return (
    <EditorToolbar
      label={t.toolbarLabel}
      onAction={(id) => onFormat(id as FormatKind)}
      items={ORDER.map((kind) => ({ id: kind, label: t.toolbar[kind].label, face: FACE[kind], disabled }))}
    />
  );
}
