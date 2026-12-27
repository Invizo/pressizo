"use client";

import { Select } from "@studio/ui";
import { useId, useState } from "react";
import { AI_TOOLS, toolById, type AiTool, type AiToolId, type ToolStep } from "../../lib/ai-tools";
import { connectionsText as c } from "../../lib/connections-text";
import { toolsText as t } from "../../lib/tools-text";
import { Ask } from "./ask";
import { CopyText } from "./copy-text";

/** Who can call this address: everyone over https, only programs on this computer, or nobody's servers for want of https. */
export type Reach = "public" | "local" | "insecure";

export function reachOf(address: string): Reach {
  const { hostname, protocol } = new URL(address);
  const local =
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname);
  if (local) return "local";
  return protocol === "https:" ? "public" : "insecure";
}

/** The address of one connection: the Studio's address for tools with the code at its end. */
export const withCode = (address: string, code: string): string => `${address}/${code}`;

/** Names what is copied, for a tool or for the person who gets it. */
export const LINE_LABEL: Record<AiTool["kind"], (name: string) => string> = {
  command: c.commandFor,
  address: c.addressFor,
  message: c.messageFor,
  entry: c.entryFor,
};

/** False for a tool whose maker's servers would have to call an address they cannot reach. */
export const reachable = (tool: AiTool, address: string): boolean =>
  tool.from !== "servers" || reachOf(address) === "public";

export function useTool(): [AiTool, (id: AiToolId) => void] {
  const [id, setId] = useState<AiToolId>("claude-code");
  return [toolById(id), setId];
}

const OPTIONS = AI_TOOLS.map((tool) => ({ value: tool.id, label: tool.name }));

export function ToolPicker({ tool, onChange }: { tool: AiTool; onChange: (id: AiToolId) => void }) {
  const id = useId();
  return (
    <div className="grid gap-1 sm:max-w-72">
      <label htmlFor={id} className="font-medium">
        {c.toolLabel}
      </label>
      <Select id={id} options={OPTIONS} value={tool.id} onValueChange={(v) => onChange(v as AiToolId)} />
    </div>
  );
}

/** Why a tool cannot use this Studio's address, or nothing when it can. */
export function ReachNote({ tool, address }: { tool: AiTool; address: string }) {
  const reach = reachOf(address);
  const { host } = new URL(address);
  const text = !reachable(tool, address)
    ? (reach === "local" ? t.localNote : t.insecureNote)(host, tool.name)
    : tool.from === "either" && reach === "local"
      ? t.localOther(host)
      : null;
  return text ? <p className="max-w-[75ch] rounded-md bg-info-bg p-3 text-info">{text}</p> : null;
}

const steps = "m-0 grid list-none gap-4 p-0 [counter-reset:step]";
/** The number is drawn beside the step, so the list keeps its meaning for a screen reader. */
const step =
  "relative grid gap-1.5 pl-9 [counter-increment:step] before:absolute before:top-0 before:left-0 before:grid before:size-6 before:place-items-center before:rounded-full before:bg-nav-on before:text-xs before:font-strong before:text-link before:content-[counter(step)]";

function Step({ tool, own, step: s }: { tool: AiTool; own: string; step: ToolStep }) {
  return (
    <li className={step}>
      <span className="max-w-[75ch]">{s.text}</span>
      {s.open ? (
        <a
          href={s.open.href}
          target="_blank"
          rel="noreferrer"
          className="w-fit font-medium text-link underline touch:inline-flex touch:min-h-tap touch:items-center"
        >
          {s.open.label}
        </a>
      ) : null}
      {s.line ? (
        <CopyText
          label={tool.kind === "address" ? c.addressLabel : LINE_LABEL[tool.kind](tool.name)}
          value={tool.line(own)}
          rows={tool.rows}
          hideLabel
        />
      ) : null}
      {s.command ? <CopyText label={s.command.label} value={s.command.value} hideLabel /> : null}
      {s.note ? <span className="max-w-[75ch] text-xs text-text-2">{s.note}</span> : null}
      {s.retry ? (
        <details className="text-xs text-text-2">
          <summary className="w-fit cursor-pointer font-medium text-link touch:min-h-tap touch:content-center">
            {s.retry.ask}
          </summary>
          <div className="grid gap-1.5 pt-1.5">
            {s.retry.text}
            <CopyText label={s.retry.label} value={s.retry.value} hideLabel />
          </div>
        </details>
      ) : null}
    </li>
  );
}

/** How one person connects a tool with their own code. Everything shown can be copied and used as it is. */
export function HowToConnect({
  address,
  code,
  asks,
}: {
  /** The Studio's address for tools, without a code. */
  address: string;
  code: string;
  /** Questions to try, only where the reader is the one who connects. */
  asks: readonly string[];
}) {
  const [tool, setTool] = useTool();
  const own = withCode(address, code);
  return (
    <div className="grid gap-4">
      <ToolPicker tool={tool} onChange={setTool} />
      <ReachNote tool={tool} address={address} />
      {reachable(tool, address) ? (
        // Keyed by the tool: "Copied" and an open answer belong to the tool they were shown for.
        <ol key={tool.id} className={steps}>
          {tool.steps.map((s) => (
            <Step key={s.text} tool={tool} own={own} step={s} />
          ))}
        </ol>
      ) : null}
      {asks.length > 0 ? (
        <div className="grid gap-2 border-t border-border pt-4">
          <p className="font-medium">{t.tryHeading}</p>
          {asks.map((ask) => (
            <Ask key={ask} text={ask} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
