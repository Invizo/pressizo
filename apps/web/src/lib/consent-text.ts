import type { ConsentState } from "@studio/core/tools/oauth/consent";
import type { RequestView } from "@studio/core/tools/oauth/authorize";

/** Words on the page that asks whether a tool may use the Studio. The scopes' own words are SCOPE_TEXT. */
export const consentText = {
  pageTitle: "Allow a tool",
  title: (name: string) => `Allow \u201c${name}\u201d to use your Studio?`,
  intro:
    "A tool that calls itself by this name wants to work here as you. The Studio cannot check the name, so go on only if you have just started this yourself.",
  site: "Belongs to",
  siteClaimed: (host: string) => `${host} (the tool says so, not checked)`,
  siteUnknown: "It names no site",
  target: "Answer goes to",
  targetComputer: (host: string) => `A program on this computer (${host})`,
  targetApp: (scheme: string) => `The app on this computer that opens \u201c${scheme}\u201d links`,
  account: "Works as",
  connection: "Connection",
  connectionApps: (names: readonly string[]) => `only for ${names.join(", ")}`,
  scopes: "What it may do",
  publishAdvice:
    "Leave this out unless you need it. A text the tool reads could talk it into publishing something you did not want.",
  readOnlyNow: "Tools may only read in this Studio now, so this has no effect until an Owner changes that.",
  publishingOffNow:
    "Publishing by tools is off in this Studio now, so this has no effect until an Owner turns it on.",
  limits:
    "It never gets more than your own role allows, and it cannot reach roles, members, setup or the sign-ins of social accounts. You can end its access at any time on the API & MCP page.",
  allow: "Allow",
  deny: "Do not allow",
  chooseOne: "Choose at least one thing it may do, or do not allow it.",
  allowed: (name: string) => `Allowed. Going back to ${name}. You can close this page if it stays open.`,
  denied: (name: string) => `Not allowed. Going back to ${name}. You can close this page if it stays open.`,
  failed: "The Studio could not be reached, so nothing was allowed. Check your connection and try again.",
  openStudio: "Open the Studio",
  openSettings: "Open API & MCP",
} as const;

export function targetText(target: RequestView["target"]): string {
  if (target.kind === "site") return target.host;
  return target.kind === "computer"
    ? consentText.targetComputer(target.host)
    : consentText.targetApp(target.scheme);
}

export const siteText = (site: RequestView["site"]): string =>
  site === null ? consentText.siteUnknown : site.checked ? site.host : consentText.siteClaimed(site.host);

type Stopped = Exclude<ConsentState, { kind: "ask" } | { kind: "redirect" }>;
const STOPPED: Record<Stopped["code"], { title: string; body: string }> = {
  unknown_client: {
    title: "The Studio does not know this tool",
    body: "It could not read who is asking, so nothing was allowed. Start again in the tool. If that does not help, remove this Studio there and add it again.",
  },
  wrong_return_address: {
    title: "This request was stopped",
    body: "The tool wants the answer sent to an address it has never named, which can mean that someone else made this link. Nothing was allowed and nothing was sent.",
  },
  unreadable: {
    title: "This link is incomplete",
    body: "The link does not say which tool is asking. Nothing was allowed. Start again in the tool.",
  },
  unacceptable: {
    title: "The Studio cannot use this request",
    body: "Nothing was allowed. Start again in the tool, or tell its maker what the Studio said.",
  },
  tools_off: { title: "Tools are off in this Studio", body: "Nothing was allowed." },
  tools_owners_only: { title: "Only Owners may connect tools here", body: "Nothing was allowed." },
  tools_not_chosen: { title: "You may not connect your own tools here", body: "Nothing was allowed." },
  connection_not_yours: {
    title: "This code is not for you",
    body: "Nothing was allowed. Your own connections are on the API & MCP page. If you are signed in as the wrong member, sign out first.",
  },
  connection_paused: { title: "This connection is paused", body: "Nothing was allowed." },
  preview_read_only: {
    title: "End the role preview first",
    body: "End the preview in the Studio, then open the tool\u2019s link again.",
  },
  rate_limited: { title: "Too many tries", body: "Open the tool\u2019s link again in a few minutes." },
};

/** What to say when the page has nothing to ask: the reason, and what to do. */
export function stoppedText(state: Stopped): { title: string; body: string } {
  const { title, body } = STOPPED[state.code];
  const reason = "message" in state && state.code !== "rate_limited" ? state.message : "";
  return { title, body: reason ? `${reason} ${body}` : body };
}
