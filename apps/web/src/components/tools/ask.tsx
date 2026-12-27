"use client";

import { useToast } from "@studio/ui";
import { useState } from "react";
import { toolsText as t } from "../../lib/tools-text";

/** A question to ask a connected tool. The whole row copies it. */
export function Ask({ text }: { text: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.show({ title: t.askFailed, tone: "error" });
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className="flex min-h-tap w-full items-center justify-between gap-3 rounded-md bg-surface-2 px-3 py-2 text-left text-sm transition-colors duration-(--motion-fast) hover:bg-hover active:bg-pressed"
    >
      <span className="min-w-0">{text}</span>
      <span aria-live="polite" className="flex-none text-xs font-medium text-link">
        {copied ? t.copied : t.copy}
      </span>
    </button>
  );
}
