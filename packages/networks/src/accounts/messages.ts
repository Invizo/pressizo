import { NETWORK_NAMES, type NetworkId } from "../media-limits";

/** Texts the member reads. One place, so the copy review and the no-dash check cover all of it. */
export const ACCOUNT_MESSAGES = {
  notSetUp: "Set up needed",
  notSetUpFor: (network: string) =>
    `${network} is not set up yet, so nothing was started. An Owner can set it up with Set up ${network} on the Accounts page, then you can connect.`,
  notSetUpMember: (network: string) =>
    `Ask an Owner to set up ${network} on the Accounts page. Once that is done you can connect accounts.`,
  blueskyOff:
    "Bluesky is switched off for this Studio, so nothing was started. Ask an Owner to switch it on.",
  cancelled: "Connection cancelled",
  cancelledHelp: "Nothing was saved. You can start again whenever you like.",
  stateInvalid:
    "That sign-in link did not match the one you started here, or it took too long. Nothing was saved. Start again from the Accounts page.",
  exchangeFailed: (network: string, detail: string) =>
    `${network} did not finish the connection (${detail}). Nothing was saved. Try again, and if it repeats check the app settings on the server.`,
  missingPermissions: (network: string, missing: string[]) =>
    `${network} did not grant everything needed to post (${missing.join(", ")}). Connect again and keep every permission ticked.`,
  permissionsRefused: (network: string) =>
    `${network} refused the permissions the Studio asked for, because the developer app does not have them. Nothing was saved. An Owner can compare the app with the ${network} setup steps on the Accounts page.`,
  nothingToConnect: (network: string) =>
    `${network} signed you in, but no account was found to connect. Check you have the right role on the page or channel, then try again.`,
  pendingGone: "That selection expired. Start the connection again.",
  chooseOne: "Choose at least one account to connect.",
  linkOne: "Link the account to at least one app or to the company.",
  linkOutsideScope: "You can only link accounts to the apps you work on.",
  companyNeedsAll: "Only members who work on every app can link an account to the company.",
  companyAccount:
    "This account posts for the whole company. You can post with it, and somebody who works on every app can change it.",
  appNotFound: "One of the chosen apps does not exist.",
  refusedBluesky:
    "Bluesky did not accept that handle and app password. Create an app password in Bluesky under Settings, Privacy and security, App passwords.",
  blueskyFields: "Enter your Bluesky handle and an app password.",
  connected: (name: string) => `${name} is connected.`,
  reconnectNeeded: "Reconnect needed",
  resumeNeedsReconnect: (name: string) =>
    `${name} needs to be reconnected first. Reconnect it on the Accounts page, and its queue starts again.`,
  pausedPost: "Paused: account needs reconnecting",
  queuePausedNote: "Paused: this account's queue is paused",
  disconnectedNote: (name: string) =>
    `The account ${name} was disconnected, so this post went back to drafts.`,
  disconnectedNoRevoke: (network: string) =>
    `${network} does not let the Studio remove its access. Remove the app in your ${network} settings to finish.`,
  reconnectMailSubject: (name: string, network: string) => `Reconnect needed: ${name} on ${network}`,
  reconnectMailBody: (name: string, network: string, link: string, paused: number) =>
    `The Studio lost access to ${name} on ${network}. Queued posts for this account are paused${paused ? ` (${paused} waiting)` : ""} until someone reconnects it.\n\nReconnect it here: ${link}\n`,
  reconnectNotice: (name: string, network: string) =>
    `${name} on ${network} needs to be reconnected. Its queued posts are paused.`,
  noAccess: "You do not have access to that account.",
  notFound: "That account does not exist.",
} as const;

export const networkName = (id: NetworkId): string => NETWORK_NAMES[id];
