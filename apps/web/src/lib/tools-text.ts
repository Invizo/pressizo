/** Words on the pages MCP and API, Scripts, and in their dialogs. */
export const toolsText = {
  mcpTitle: "MCP",
  mcpIntro:
    "Use the Studio from Claude, ChatGPT or another AI tool. A tool acts as you: it sees and changes what your role lets you see and change, and every call is in the activity log.",
  apiTitle: "API",
  scriptsTitle: "Scripts",
  scriptsIntro:
    "Use the Studio from a script or another service. It acts as you: it sees and changes what your role lets you see and change, and every call is in the activity log.",

  onlyApp: (name: string) =>
    `Only connections that reach ${name} are shown. Who may create them is the same for every app.`,
  hiddenTools: (n: number) =>
    n === 1 ? "1 connection for other apps is not shown." : `${n} connections for other apps are not shown.`,
  onlyAppTokens: (name: string) => `Only access tokens that reach ${name} are shown.`,
  hiddenTokens: (n: number) =>
    n === 1 ? "1 token for other apps is not shown." : `${n} tokens for other apps are not shown.`,

  // Workspace settings (Owner)
  settingsHeading: "Who may create their own connection",
  settingsOff: "Connected tools are off. Choose who may create a connection, then save.",
  settingsTokens: "The same people may create access tokens for scripts.",
  accessOff: "Nobody",
  accessOffHelp:
    "No call from outside is answered. Tools that were connected before stop until you turn this on again.",
  accessOwners: "Owners",
  accessOwnersHelp:
    "Everyone else needs someone with the permission Manage connections to make one for them.",
  accessChosen: "Chosen roles and people",
  accessChosenHelp: "Owners, and the roles and people you choose below.",
  chosenNobody: "Choose at least one role or person, or choose Owners.",
  accessEveryone: "Everyone",
  accessEveryoneHelp: "Every member can. What a tool may do still depends on their role and apps.",
  limitsLegend: "What tools may do",
  readOnly: "Only reading",
  readOnlyHelp:
    "Tools can look things up. They cannot create or change anything, whatever they were allowed.",
  publishing: "Allow publishing",
  publishingHelp:
    "Tools that were given the publish scope can show, schedule and hide posts and send social posts. While this is off, a social post from a tool waits for approval.",
  save: "Save settings",
  saving: "Saving",
  saved: "Saved. It applies to the next call of every tool.",
  unsaved: "Not saved yet.",
  never:
    "No setting lets a tool change roles, members, setup values or AI keys, or connect GitHub or a social account.",

  // The state, for everyone who cannot change it
  offTitle: "Connected tools are off",
  offBody: "Nothing outside the Studio can read or change it. An Owner can turn tools on, on the MCP page.",
  notYouTitle: "You cannot create your own connection",
  notYouBody:
    "Someone with the permission Manage connections can make one for you. An Owner decides on the MCP page who may create their own.",
  notYouManager:
    "You can create them for others and manage those. An Owner decides on the MCP page who may create their own.",
  tokensOffTitle: "Access tokens are off",
  notYouTokenTitle: "You cannot create an access token",
  notYouTokenBody: "An Owner decides on the MCP page who may create access tokens and connections.",
  openMcp: "Open MCP",
  readOnlyNote: "Tools can only read in this Studio now. An Owner can change that on the MCP page.",
  publishingNote:
    "Tools cannot publish in this Studio now. A social post from a tool waits for approval. An Owner can change that on the MCP page.",

  // How to connect: where the Studio's address cannot be reached
  localNote: (host: string, tool: string) =>
    `This Studio runs at ${host}, which only this computer can reach. To connect ${tool}, it needs a public https address, because the connection comes from the maker's servers. Tools that run on this computer, such as Claude Code and Codex, can connect.`,
  insecureNote: (host: string, tool: string) =>
    `This Studio runs at ${host} without https. To connect ${tool}, it needs a public https address, because the connection comes from the maker's servers.`,
  localOther: (host: string) =>
    `This Studio runs at ${host}, which only this computer can reach. A tool that runs on this computer can connect. A tool that connects from its maker's servers cannot.`,
  scriptsHeading: "Scripts and other services",
  scriptsBody:
    "They use the REST API with an access token. AI tools do not need one: connect them under MCP.",
  description: "Description of the API (OpenAPI)",
  baseLabel: "Address of the REST API",

  // Things to ask once connected
  tryHeading: "Then try asking",
  tryAsks: ["What needs my attention in the Studio?", "What is on the content calendar next month?"],
  tryWriting: "Draft a blog post from my next idea and keep it hidden.",
  askFailed: "The browser did not allow copying. Type the question instead.",
  discard: "Discard changes",

  // Lists
  tokensHeading: "Access tokens",
  olderHeading: "Apps connected without a code",
  olderIntro:
    "They were connected before connections had codes and work as before. To limit one, end it here and create a connection for it.",
  othersTokensHeading: "Access tokens of other members",
  othersAppsHeading: "Older apps of other members",
  othersIntro: "You manage these and can end them.",
  ownersEnd: "Only an Owner can end this",
  paused: "These do not work while you cannot create your own.",
  from: (site: string) => `From ${site}`,
  kindApp: "App",
  kindToken: "Access token",
  tokenMark: (lastFour: string) => `ends in ${lastFour}`,
  connectedOn: (date: string) => `Connected ${date}`,
  endsOn: (date: string) => `Works until ${date}`,
  endedOn: (date: string) => `Ended ${date}`,
  lastUsed: (stamp: string) => `Last used ${stamp}`,
  neverUsed: "Not used yet",
  onlyApps: (names: string) => `Only ${names}`,
  ended: "Ended",
  end: "End access",
  remove: "Remove",
  endLabel: (name: string, member: string | null) => `End access of ${name}${member ? ` (${member})` : ""}`,
  removeLabel: (name: string, member: string | null) =>
    `Remove ${name} from the list${member ? ` (${member})` : ""}`,
  endTitle: (name: string) => `End access of ${name}?`,
  endTokenBody:
    "A script or service that uses this token stops working with its next call. The token cannot be turned on again.",
  endAppBody: "The app stops working with its next call. To use it again, connect it again.",
  ending: "Ending access",
  endedToast: (name: string) => `${name} has no access any more.`,
  removedToast: (name: string) => `${name} is removed.`,

  // Create a token
  create: "Create an access token",
  createTitle: "Create an access token",
  createIntro:
    "For a script or a service that cannot open a browser to sign in. AI tools that sign in do not need one.",
  nameLabel: "Name",
  nameHelp: "It appears in the activity log, so name the script or service.",
  scopesLegend: "What it may do",
  publishingOff: "Has no effect until an Owner allows publishing on the MCP page.",
  writingOff: "Has no effect while tools may only read.",
  daysLabel: "Works until",
  days: (n: number, date: string) => (n === 365 ? `${date} (one year)` : `${date} (${n} days)`),
  appsLegend: "Which apps",
  allApps: "All my apps",
  someApps: "Only these",
  cancel: "Cancel",
  createSubmit: "Create token",
  creating: "Creating",

  // Shown once
  onceHeading: (name: string) => `Your token "${name}"`,
  onceBody: "Copy it now. The Studio does not keep it and cannot show it again.",
  onceLabel: "Access token",
  onceDone: "I have copied it",

  copy: "Copy",
  copied: "Copied",
  copyLabel: (what: string) => `Copy: ${what}`,
  copyFailed: "Copying was not allowed. The text is selected: copy it with the keyboard.",
  noNetwork: "The Studio did not answer. Check your connection and try again.",
  failed: "That did not work. Reload the page and try again.",
} as const;
