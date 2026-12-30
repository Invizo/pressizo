import { ownerActionsPointer } from "@studio/core/owner-actions";

const list = new Intl.ListFormat("en", { type: "conjunction" });
const queuedPosts = (n: number) => (n === 1 ? "1 queued post is" : `${n} queued posts are`);

/** Words on the Accounts page. */
export const accountsText = {
  title: "Accounts",
  deniedTitle: "You don't have access to this page",
  // the line under the title
  leadSetup:
    "No accounts are connected yet. Each network needs a developer app of your own, set up once. After that, connecting an account is a single sign-in.",
  leadAsk:
    "No accounts are connected yet. An Owner sets each network up once. After that you can connect accounts here.",
  leadReadyScoped:
    "There is no account you can post to yet. Connect one for your apps below. Nothing is posted by connecting.",
  leadReady: "No accounts are connected yet. Connect one below. Nothing is posted by connecting.",
  leadCount: (accounts: number, networks: number) =>
    `${accounts === 1 ? "1 account" : `${accounts} accounts`} on ${networks === 1 ? "1 network" : `${networks} networks`}.`,
  leadAllPost: (accounts: number) => (accounts === 1 ? "It can post." : "All of them can post."),
  leadPaused: (paused: number, accounts: number) =>
    accounts === 1
      ? "Its queue is paused, so posts wait."
      : paused === accounts
        ? "All queues are paused, so posts wait."
        : `${paused} of ${accounts} queues ${paused === 1 ? "is" : "are"} paused, so posts wait there.`,
  openQueue: "Open the queue",
  needsSignIn: (name: string, network: string) => `${name} on ${network} needs a new sign-in`,
  // the list
  listLabel: "Connected accounts",
  accountColumn: "Account",
  postsForColumn: "Posts for",
  postsForTitle: (account: string) => `${account} posts for`,
  andMore: (others: number) => `and ${others} more`,
  postsForNothing: "Nothing yet",
  postsForButton: (account: string, network: string, answer: string) =>
    `${account} on ${network} posts for ${answer}. Change`,
  socialOff: "Social is off",
  postsFor: (account: string, network: string, app: string) => `${account} on ${network} posts for ${app}`,
  postsForChanged: (account: string, network: string, app: string, on: boolean) =>
    `${account} on ${network} ${on ? "now posts" : "no longer posts"} for ${app}.`,
  lastLink: (name: string, company: boolean) =>
    `${name} needs at least one app${company ? " or the whole company" : ""}. To stop posting to it, disconnect it.`,
  undo: "Undo",
  undoHint: "Open what the account posts for and turn the tick round again",
  // what works at the address the Studio runs at
  reachTitle: "What works at this address",
  reachIntro: (address: string) =>
    `The Studio runs at ${address}. Some networks accept only certain addresses, and some fetch pictures and video themselves.`,
  reachPart: { connect: "Connect", text: "Text only", files: "With files" },
  reachYes: "Yes",
  reachNo: "No",
  whoSees: "Members see the accounts of the apps they work on and those of the whole company.",
  companyOnly: "Somebody who works on every app can change it.",
  companyLost: (network: string) =>
    `${network} no longer accepts the saved access. Ask somebody who works on every app to sign in again.`,
  moreFor: (name: string, network: string) => `More for ${name} on ${network}`,
  writePost: "Write a post",
  signInAgain: "Sign in again",
  addTitle: "Add an account",
  connect: "Connect",
  readyToConnect: "Ready to connect",
  connectedCount: (accounts: number) => (accounts === 1 ? "1 account" : `${accounts} accounts`),
  connectAnotherOf: (network: string) => `Connect another ${network} account`,
  changeDeveloperApp: "Change a developer app",
  statusConnected: "Connected",
  statusReconnect: "Reconnect needed",
  reconnectBody: (network: string, paused: number) =>
    paused > 0
      ? `${network} no longer accepts the saved access. ${queuedPosts(paused)} paused until you sign in again.`
      : `${network} no longer accepts the saved access. Sign in again to post to this account.`,
  company: "Whole company",
  companyInSentence: "the whole company",
  connectedBy: (name: string) => `Connected by ${name}`,
  queuePaused: "Queue paused",
  kind: {
    profile: "Profile",
    company_page: "Company page",
    page: "Facebook Page",
    instagram: "Instagram account",
    channel: "YouTube channel",
    account: "Account",
  } as Record<string, string>,
  linksSaved: (name: string) => `The apps ${name} posts for are saved.`,
  reconnect: "Reconnect",
  reconnectButton: (name: string) => `Reconnect ${name}`,
  disconnect: "Disconnect",
  disconnectTitle: (name: string) => `Disconnect ${name}?`,
  disconnectBody:
    "The Studio asks the network to end its access where the network allows it, deletes the saved access, and moves every queued post for this account back to drafts with a note. Posts already sent stay where they are.",
  disconnectConfirm: "Disconnect account",
  cancel: "Cancel",
  noSocialAppsScoped:
    "None of your apps has social posting switched on yet. Ask an Owner or Admin to turn it on under Integrations.",
  // networks
  setupNeeded: "Set up needed",
  setupNeededSteps: (steps: number) => `Set up needed, ${steps} steps`,
  setupNeededMember: (network: string) =>
    `Ask an Owner to set up ${network}. Once that is done you can connect accounts here.`,
  setupButton: (network: string) => `Set up ${network}`,
  setupBoth: "Set up both",
  setupBothOf: (networks: string) => `Set up both, ${networks}`,
  continueSetup: "Continue setup",
  continueSetupOf: (networks: string) => `Continue setup of ${networks}`,
  changeSetupButton: (network: string) => `Change ${network} setup`,
  setupTitle: (network: string) => `Set up ${network}`,
  setupCovers: (names: string) => `Saving this covers ${names}.`,
  openPortal: (portal: string) => `Open ${portal}`,
  stepsLabel: "Setup steps",
  stepsDone: (done: number, all: number) => `${done} of ${all} steps done`,
  stepDone: "Done, next step",
  stepNotDone: "Not done yet",
  callbackHeading: "Callback address",
  copy: "Copy",
  copyButton: (label: string) => `Copy ${label}`,
  callbackName: (network: string) => `${network} callback address`,
  copied: "Copied",
  copyFailed: "Could not copy. Select the address and copy it by hand.",
  show: "Show",
  hide: "Hide",
  showSecret: "Show secret",
  hideSecret: "Hide secret",
  secretSavedPlaceholder: "Saved. Type a new value to replace it.",
  secretSaved: "Saved",
  permissionsHeading: "What the Studio will ask for",
  reviewHeading: "App review",
  saveSetup: "Save setup",
  savingSetup: "Saving",
  removeSetup: "Remove setup",
  removeTitle: (network: string) => `Remove the ${network} setup?`,
  removeBody:
    "Accounts that are already connected stay listed. Each one shows Reconnect needed once its access needs renewing, and nobody can connect a new account until the setup is saved again.",
  removeConfirm: "Remove setup",
  keepSetup: "Keep it",
  removing: "Removing",
  sourceServer: "Set by the server",
  sourceServerBody: `The server supplies these values, so they cannot be changed here. ${ownerActionsPointer("networks")}`,
  sourceStored: (date: string) => `Saved in the Studio. Last changed ${date}.`,
  unreadableBody:
    "The saved values can no longer be read, because the Studio's encryption key changed. Enter them again to connect accounts.",
  setupSaved: (names: string) => `${names} setup saved.`,
  noPortal: "No developer app is needed.",
  whatNext: "What happens next",
  nextSteps: (network: string) => [
    `You go to ${network} and sign in there. The Studio never sees your password.`,
    `${network} shows what the Studio is asking for. You approve it.`,
    "You come back here and choose which accounts to connect.",
  ],
  connectButton: (network: string) => `Connect ${network}`,
  connectIntro: "Nothing is posted by connecting.",
  permissionsIntro: (network: string) => `The Studio will ask ${network} for permission to:`,
  continueTo: (network: string) => `Continue to ${network}`,
  redirecting: "Opening",
  blueskyIntro:
    "Bluesky uses an app password instead of a sign-in screen. Create one in Bluesky under Settings, Privacy and security, App passwords. It is stored encrypted and you can delete it on Bluesky at any time.",
  handleLabel: "Bluesky handle",
  handleHelp: "For example name.bsky.social",
  passwordLabel: "App password",
  blueskyConnect: "Check and continue",
  checking: "Checking",
  // pending selection
  found: (network: string, accounts: number) =>
    `${network} found ${accounts === 1 ? "1 account" : `${accounts} accounts`}`,
  pendingBody: (accounts: number) =>
    accounts === 1 ? "Connect it, or start over with another sign-in." : "Choose the ones to connect.",
  willPostFor: (names: string[]) => `Posts for ${list.format(names)}`,
  settledByName:
    "An account with the name of one of your apps posts for that app, any other for the whole company. You can change it in the list after connecting.",
  changeLater: "You can change what an account posts for in the list after connecting.",
  whatFor: (names: string[]) => `What ${names.length === 1 ? "does" : "do"} ${list.format(names)} post for?`,
  chooseApp: "Choose an app",
  connectTarget: (name: string) => `Connect ${name}`,
  chooseOne: "Choose at least one account to connect.",
  choosePostsFor: (names: string[]) =>
    `Choose what ${list.format(names)} ${names.length === 1 ? "posts" : "post"} for.`,
  alreadyConnected: "Already connected, signing in again refreshes its access",
  confirmConnect: (accounts: number) =>
    accounts === 0 ? "Connect" : accounts === 1 ? "Connect 1 account" : `Connect ${accounts} accounts`,
  connecting: "Connecting",
  discard: "Start over",
  accountsConnected: (n: number) => (n === 1 ? "The account is connected." : `${n} accounts are connected.`),
  // results from the callback
  cancelled: "Connection cancelled",
  cancelledBody: "Nothing was saved. You can start again whenever you like.",
  invalid:
    "That sign-in link did not match the one started in this browser, or it took too long. Nothing was saved. Start again below.",
  errorTitle: "The connection did not finish",
  failed: "That did not work. Try again, and if it repeats reload the page.",
  noNetwork: "The network could not be reached. Check the connection and try again.",
} as const;
