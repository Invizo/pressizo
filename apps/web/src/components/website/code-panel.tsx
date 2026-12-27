"use client";

import { Button, cn, Tabs, TabsContent, TabsList, TabsTrigger } from "@studio/ui";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { toolsText as t } from "../../lib/tools-text";

type Kind = "json" | "js" | "shell";
export type Panel = { id: string; label: string; code: string; kind: Kind };

const TEXT = String.raw`"(?:[^"\\]|\\.)*"`;
const PARTS: Record<Kind, RegExp> = {
  // A name in JSON is a string before a colon. It stays plain, so the values stand out.
  json: new RegExp(`(?<text>${TEXT})(?!\\s*:)|(?<value>\\bnull\\b|(?<![\\w"-])\\d+(?![\\w"-]))|${TEXT}`, "g"),
  js: new RegExp(`(?<text>${TEXT}|\`[^\`]*\`)|(?<note>//.*)`, "g"),
  shell: new RegExp(`(?<text>${TEXT})|(?<note># .*)`, "g"),
};
const TONES = { text: "text-ok", value: "text-info", note: "text-text-2" } as const;

function coloured(code: string, kind: Kind): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const found of code.matchAll(PARTS[kind])) {
    const tone = (["text", "value", "note"] as const).find((name) => found.groups?.[name] !== undefined);
    if (!tone) continue;
    out.push(
      code.slice(from, found.index),
      <span key={found.index} className={TONES[tone]}>
        {found[0]}
      </span>,
    );
    from = found.index + found[0].length;
  }
  return [...out, code.slice(from)];
}

/** Copies the text. When the browser refuses, it selects what is on the screen, so the keyboard can. */
function CopyButton({
  label,
  value,
  from,
}: {
  label: string;
  value: string;
  from: RefObject<HTMLElement | null>;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      setTimeout(() => setState("idle"), 2500);
    } catch {
      if (from.current) window.getSelection()?.selectAllChildren(from.current);
      setState("failed");
    }
  }
  return (
    <div className="ml-auto flex items-center gap-2">
      <p role="status" className={state === "failed" ? "text-xs text-text-2" : "sr-only"}>
        {state === "copied" ? t.copied : state === "failed" ? t.copyFailed : ""}
      </p>
      <Button onClick={copy} aria-label={t.copyLabel(label)}>
        {state === "copied" ? t.copied : t.copy}
      </Button>
    </div>
  );
}

const frame = "min-w-0 overflow-hidden rounded-lg bg-surface shadow-card";
const bar = "flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2 pr-2 pl-4";
const body = "overflow-x-auto p-4 focus-visible:-outline-offset-2";
const Code = ({ panel }: { panel: Panel }) => (
  <pre className="m-0 w-max min-w-full font-mono text-xs leading-relaxed">
    <code>{coloured(panel.code, panel.kind)}</code>
  </pre>
);

/** Code with a name and a copy button. More than one panel gets tabs. Long lines scroll inside, never the page. */
export function CodePanel({
  title,
  label,
  panels,
  value,
  onValueChange,
}: {
  title: string;
  /** Says on its own what the code is, also without the page around it. */
  label: string;
  panels: readonly [Panel, ...Panel[]];
  value?: string;
  onValueChange?: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(panels[0].id);
  const open = panels.find((p) => p.id === (value ?? own)) ?? panels[0];
  const copy = <CopyButton key={open.id} label={label} value={open.code} from={box} />;
  if (panels.length === 1)
    return (
      <div role="group" aria-label={label} className={frame}>
        <div className={bar}>
          <span className="font-medium">{title}</span>
          {copy}
        </div>
        <div ref={box} tabIndex={0} role="region" aria-label={`${label}, code`} className={body}>
          <Code panel={open} />
        </div>
      </div>
    );
  return (
    <Tabs value={open.id} onValueChange={onValueChange ?? setOwn} asChild>
      <div role="group" aria-label={label} className={frame}>
        <div className={bar}>
          <span className="font-medium">{title}</span>
          <TabsList aria-label={label} className="border-b-0 p-0">
            {panels.map((p) => (
              <TabsTrigger key={p.id} value={p.id} className="px-2">
                {p.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {copy}
        </div>
        <div ref={box}>
          {panels.map((p) => (
            <TabsContent key={p.id} value={p.id} className={cn("pt-4", body)}>
              <Code panel={p} />
            </TabsContent>
          ))}
        </div>
      </div>
    </Tabs>
  );
}

/** The address of a request, with its method. It wraps, so all of it can be read. */
export function Address({ label, value }: { label: string; value: string }) {
  const box = useRef<HTMLElement>(null);
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <code className="min-w-0 flex-1 basis-64 font-mono text-sm [overflow-wrap:anywhere]">
        <span className="font-strong">GET</span> <span ref={box}>{value}</span>
      </code>
      <CopyButton label={label} value={value} from={box} />
    </div>
  );
}
