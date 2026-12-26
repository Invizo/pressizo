"use client";

import { Button, controlClass } from "@studio/ui";
import { useId, useRef, useState } from "react";
import { toolsText as t } from "../../lib/tools-text";

/** A line to copy as it is: read-only, selected on focus, with a button. Long lines wrap, nothing is cut off. */
export function CopyText({
  label,
  value,
  rows = 1,
  hideLabel = false,
}: {
  label: string;
  value: string;
  rows?: number;
  hideLabel?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      setTimeout(() => setState("idle"), 2500);
    } catch {
      field.current?.focus();
      field.current?.select();
      setState("failed");
    }
  }
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-xs text-text-2"}>
        {label}
      </label>
      <div className="flex flex-wrap items-start gap-2">
        <textarea
          ref={field}
          id={id}
          readOnly
          rows={rows}
          value={value}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          className={`${controlClass} field-sizing-content min-w-0 flex-auto basis-56 resize-none bg-surface-2 font-mono [overflow-wrap:anywhere]`}
        />
        <Button className="min-h-8" onClick={copy} aria-label={t.copyLabel(label)}>
          {state === "copied" ? t.copied : t.copy}
        </Button>
      </div>
      <p role="status" className={state === "failed" ? "text-xs text-text-2" : "sr-only"}>
        {state === "copied" ? t.copied : state === "failed" ? t.copyFailed : ""}
      </p>
    </div>
  );
}
