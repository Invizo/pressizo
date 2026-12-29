"use client";

import type { DocNames } from "@studio/core/docs/names";
import type { DocJson } from "@studio/core/docs/schema";
import { EditorContent, useEditor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { NamesStore } from "../../../lib/docs-editor/names";
import { useDocs } from "../docs-context";
import { EditorUseProvider, type EditorUse } from "./editor-use";
import { shownExtensions } from "./shown-extensions";

/** The text of a doc that nobody can change here, such as an older version. */
export function DocReading({ docId, body, names: given }: { docId: string; body: DocJson; names: DocNames }) {
  const { timeZone } = useDocs();
  const router = useRouter();
  const [names] = useState(() => new NamesStore(given, async () => null));
  const use = useMemo<EditorUse>(
    () => ({
      docId,
      names,
      reading: true,
      day: { zone: timeZone, now: new Date() },
      go: (href, newTab) => {
        if (newTab) window.open(href, "_blank", "noopener,noreferrer");
        else router.push(href);
      },
      add: () => {},
      link: () => {},
      comment: () => {},
      change: () => {},
    }),
    [docId, names, timeZone, router],
  );
  const editor = useEditor({
    extensions: shownExtensions(use),
    content: body,
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { class: "doc-text outline-none" } },
  });
  useEffect(() => () => names.stop(), [names]);
  return (
    <EditorUseProvider value={use}>
      <EditorContent editor={editor} />
    </EditorUseProvider>
  );
}
