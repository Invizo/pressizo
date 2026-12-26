import { Button } from "@studio/ui";
import { useEffect, useRef } from "react";
import { useEditorWords } from "./editor-words";

export type ConflictData = { theirs: { text: string; sha: string } | null; mine: string };

/** Both versions side by side. The member's text is never replaced unless they choose GitHub's version. */
export function ConflictPanel({
  conflict,
  busy,
  onKeepMine,
  onUseTheirs,
  onLater,
}: {
  conflict: ConflictData;
  busy: boolean;
  onKeepMine: () => void;
  onUseTheirs: () => void;
  onLater: () => void;
}) {
  const t = useEditorWords();
  const panel = useRef<HTMLElement>(null);
  // The save button can be a screen away from here, so the panel takes the focus and comes into view.
  useEffect(() => panel.current?.focus(), []);

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-labelledby="conflict-title"
      className="grid gap-3 rounded-lg border-2 border-crit bg-surface p-4"
      data-testid="conflict"
    >
      <h2 id="conflict-title" className="text-md font-strong">
        {t.conflictTitle}
      </h2>
      <p>{conflict.theirs ? t.conflictBody : t.conflictGone}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="grid min-w-0 gap-1">
          <h3 className="text-sm font-medium">{t.conflictMine}</h3>
          <pre
            tabIndex={0}
            className="max-h-72 overflow-auto rounded-md bg-surface-2 p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"
            data-testid="conflict-mine"
          >
            {conflict.mine}
          </pre>
        </div>
        {conflict.theirs ? (
          <div className="grid min-w-0 gap-1">
            <h3 className="text-sm font-medium">{t.conflictTheirs}</h3>
            <pre
              tabIndex={0}
              className="max-h-72 overflow-auto rounded-md bg-surface-2 p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"
              data-testid="conflict-theirs"
            >
              {conflict.theirs.text}
            </pre>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" disabled={busy} onClick={onKeepMine}>
          {t.conflictKeepMine}
        </Button>
        {conflict.theirs ? (
          <Button type="button" disabled={busy} onClick={onUseTheirs}>
            {t.conflictUseTheirs}
          </Button>
        ) : null}
        <Button type="button" variant="plain" disabled={busy} onClick={onLater}>
          {t.conflictLater}
        </Button>
      </div>
    </section>
  );
}
