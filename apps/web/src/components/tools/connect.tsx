"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@studio/ui";
import { connectionsText as c } from "../../lib/connections-text";
import { toolsText as t } from "../../lib/tools-text";
import { Ask } from "./ask";
import { CopyText } from "./copy-text";

/** Where the Claude apps stand with this address: they call it from Anthropic's servers, over https only. */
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

export const claudeCodeCommand = (address: string): string =>
  `claude mcp add --transport http pressizo ${address}`;
const REMOVE_COMMAND = "claude mcp remove pressizo";

/** The address of one connection: the Studio's address for tools with the code at its end. */
export const withCode = (address: string, code: string): string => `${address}/${code}`;

/** Why the Claude apps cannot use this Studio's address, or null when they can. */
export function AppsNote({ address }: { address: string }) {
  const reach = reachOf(address);
  const { host } = new URL(address);
  return reach === "public" ? null : (
    <p className="max-w-[75ch] rounded-md bg-info-bg p-3 text-info">
      {reach === "local" ? t.localNote(host) : t.insecureNote(host)}
    </p>
  );
}

const steps = "m-0 grid list-none gap-4 p-0 [counter-reset:step]";
/** The number is drawn beside the step, so the list keeps its meaning for a screen reader. */
const step =
  "relative grid gap-1.5 pl-9 [counter-increment:step] before:absolute before:top-0 before:left-0 before:grid before:size-6 before:place-items-center before:rounded-full before:bg-nav-on before:text-xs before:font-strong before:text-link before:content-[counter(step)]";

/** How one person connects Claude with their own code. Everything shown can be copied and used as it is. */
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
  const own = withCode(address, code);
  return (
    <div className="grid gap-4">
      {/* Every panel stays in the page, so a search in the page finds it. */}
      <Tabs defaultValue="code">
        <TabsList aria-label={c.howTabs} className="px-0 pt-0">
          <TabsTrigger value="code">{c.codeTab}</TabsTrigger>
          <TabsTrigger value="apps">{c.appsTab}</TabsTrigger>
        </TabsList>
        <TabsContent value="code" forceMount className="data-[state=inactive]:hidden grid gap-4">
          <ol className={steps}>
            <li className={step}>
              {c.codeStep1}
              <CopyText label={c.commandLabel} value={claudeCodeCommand(own)} rows={2} hideLabel />
              <details className="text-xs text-text-2">
                <summary className="w-fit cursor-pointer font-medium text-link touch:min-h-tap touch:content-center">
                  {c.codeExistsAsk}
                </summary>
                <div className="grid gap-1.5 pt-1.5">
                  {c.codeExists}
                  <CopyText label={c.removeCommand} value={REMOVE_COMMAND} hideLabel />
                </div>
              </details>
            </li>
            <li className={`${step} max-w-[75ch]`}>{c.codeStep2}</li>
          </ol>
        </TabsContent>
        <TabsContent value="apps" forceMount className="data-[state=inactive]:hidden grid gap-4">
          {reachOf(address) === "public" ? (
            <ol className={steps}>
              <li className={step}>
                {c.appsStep1}
                <CopyText label={c.addressLabel} value={own} hideLabel />
                <span className="max-w-[75ch] text-xs text-text-2">{t.appsTeams}</span>
              </li>
              <li className={step}>{c.appsStep2}</li>
            </ol>
          ) : (
            <AppsNote address={address} />
          )}
        </TabsContent>
      </Tabs>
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
