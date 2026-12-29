/** Words for connections on the API & MCP page: the steps that create one, the lists and the question who may. */

const people = (n: number): string => (n === 1 ? "1 person" : `${n} people`);
const connections = (n: number): string => (n === 1 ? "1 connection" : `${n} connections`);

export const connectionsText = {
  // Lists
  ownHeading: "Your connections",
  ownIntro:
    "A connection is an address with its own code. A tool that uses it signs in as you and stays inside the limits below.",
  ownEmpty: "You have no connection yet.",
  ownEmptyFor: (app: string) => `You have no connection that reaches ${app}.`,
  ownEmptyMay:
    "Create one to use the Studio from Claude, ChatGPT, Codex or another tool. You choose what it may do first.",
  ownEmptyMayNot: "When somebody makes one for you, it appears here.",
  othersHeading: "Connections of other members",
  othersIntro: "You manage these. A change applies to the next call of the tool.",
  othersEmpty: "No other member has a connection.",
  othersEmptyFor: (app: string) => `No other member has a connection that reaches ${app}.`,
  search: "Find a person or connection",
  searchEmpty: (typed: string) => `Nothing matches “${typed}”.`,
  person: (name: string, role: string) => `${name}, ${role}`,
  allApps: "All apps",
  onlyApps: (names: string) => `Only ${names}`,
  noEnd: "No end date",
  until: (date: string) => `Works until ${date}`,
  endedOn: (date: string) => `Ended ${date}`,
  unused: "No tool has signed in yet",
  usedBy: (names: string, last: string) => `${names}, ${last}`,
  lastUsed: (stamp: string) => `last used ${stamp}`,
  neverUsed: "not used yet",
  madeBy: (name: string) => `Made by ${name}`,
  paused: "Paused",
  ended: "Ended",
  noEffect: (scopes: string, role: string) =>
    `${scopes}: no effect, because the role ${role} does not allow it.`,

  // What can be done with a row
  show: "Show code",
  hide: "Hide code",
  showLabel: (name: string, member: string | null) => `Show code of ${name}${member ? ` (${member})` : ""}`,
  hideLabel: (name: string, member: string | null) => `Hide code of ${name}${member ? ` (${member})` : ""}`,
  change: "Change",
  changeLabel: (name: string, member: string | null) => `Change ${name}${member ? ` (${member})` : ""}`,
  pause: "Pause",
  pauseLabel: (name: string, member: string | null) => `Pause ${name}${member ? ` (${member})` : ""}`,
  resume: "Resume",
  resumeLabel: (name: string, member: string | null) => `Resume ${name}${member ? ` (${member})` : ""}`,
  end: "End",
  endLabel: (name: string, member: string | null) => `End ${name}${member ? ` (${member})` : ""}`,
  endTitle: (name: string, member: string | null) => `End ${name}${member ? ` of ${member}` : ""}?`,
  endBody:
    "Every tool that uses this code stops with its next call, and the code never works again. To stop it for a while, pause it.",
  endConfirm: "End connection",
  ending: "Ending",
  remove: "Remove",
  removeLabel: (name: string, member: string | null) =>
    `Remove ${name} from the list${member ? ` (${member})` : ""}`,
  pausedToast: (name: string) => `${name} is paused. Its tools get no answer until you resume it.`,
  resumedToast: (name: string) => `${name} works again.`,
  endedToast: (name: string) => `${name} has ended.`,
  changedToast: (name: string) => `${name} is saved. It applies to the next call.`,
  givenToast: (name: string, tools: string) =>
    `${name} is saved. Start a new chat in ${tools}, so that it finds what it may do now.`,

  // Create, step by step
  create: "Create a connection",
  steps: { who: "Who", what: "What it may do", check: "Check", codes: "Connect" },
  stepOf: (n: number, all: number) => `Step ${n} of ${all}`,
  stepsLabel: "Steps",
  whoHeading: "Who is it for?",
  whoMe: "Me",
  whoMeHelp: "One connection for your own tools.",
  whoPeople: "People I choose",
  whoPeopleHelp: "One connection for each of them, every one with its own code.",
  whoRoles: "Everyone with a role",
  whoRolesHelp: "One for each person who has the role now. Someone who gets the role later needs their own.",
  peopleLegend: "People",
  peopleSearch: "Find by name, email or role",
  rolesLegend: "Roles",
  you: "you",
  nobodyInRole: "Nobody has this role now",
  inRole: (n: number, names: string) => `${people(n)}: ${names}`,
  chosen: (n: number) => (n === 0 ? "Nobody chosen yet" : `${people(n)} chosen`),
  noOthers: "You are the only active member. Invite people on the Team page first.",
  ownersAside: "Owners are not in this list. Only an Owner can make a connection for an Owner.",
  needPeople: "Choose at least one person.",
  needRole: "Choose at least one role.",
  tooMany: (max: number) => `Choose at most ${max} people at once.`,

  whatHeading: "What may it do?",
  nameLabel: "Name",
  nameHelp: "It appears in the list and in the activity log, so name the tool or what it is for.",
  nameStart: "AI tools",
  scopesLegend: "Allowed",
  readHelp:
    "See posts, the calendar, the plan, projects and tasks, files, numbers and activity, as far as the role allows.",
  writingOff: "Has no effect while tools may only read in this Studio.",
  publishingOff: "Has no effect until an Owner allows publishing on this page.",
  noEffectFor: (names: string) => `No effect for ${names}: their role does not allow it.`,
  appsLegend: "Which apps",
  appsAll: "All apps the person works on",
  appsAllOwn: "All my apps",
  appsSome: "Only these",
  daysLabel: "Works until",
  daysNone: "No end date",
  daysKeep: (date: string | null) => (date ? `${date}, as now` : "No end date, as now"),
  days: (n: number, date: string) => (n === 365 ? `${date} (one year)` : `${date} (${n} days)`),
  needName: "Give the connection a name.",
  needScope: "Choose at least one thing the connection may do.",
  needApp: "Choose at least one app, or all of them.",

  checkHeading: (n: number) => (n === 1 ? "Check the connection" : `Check the ${n} connections`),
  checkIntro: (name: string, until: string) => `Name: ${name}. ${until}.`,
  checkNothing: "Nothing: the role allows none of this",
  checkNoApp: "None of the chosen apps",
  submit: (n: number) => (n === 1 ? "Create connection" : `Create ${n} connections`),
  creating: "Creating",

  codesHeading: (n: number) => (n === 1 ? "The connection is ready" : `${connections(n)} are ready`),
  codesOwn: "The code belongs to you: it works only after you sign in.",
  codesOther: (name: string) =>
    `Send this to ${name}. The code works only after ${name} signs in to the Studio. They also find it on their own API & MCP page.`,
  codesMany:
    "Send each person their own line. A code works only after its person signs in to the Studio. They also find it on their own API & MCP page.",
  commandFor: (name: string) => `Command for ${name}`,
  addressFor: (name: string) => `Address for ${name}`,
  messageFor: (name: string) => `Message for ${name}`,
  entryFor: (name: string) => `Entry for ${name}`,
  copyAll: "Copy all",
  copyAllDone: "All copied",
  copyAllFailed: "The browser did not allow copying. Copy the lines one by one.",

  next: "Next",
  back: "Back",
  done: "Done",
  cancel: "Cancel",

  // Change
  changeTitle: (name: string) => `Change ${name}`,
  changeMore:
    "A tool that is signed in gets less at once. To get more, it has to sign in again, and the person allows it.",
  changeMoreOwn:
    "A tool that is signed in gets less at once. It gets more only where you say so here, or when it signs in again.",
  alsoFor: (scope: string, tools: string) => `Also give “${scope}” to ${tools}, signed in already`,
  save: "Save changes",
  saving: "Saving",

  // How to connect
  toolLabel: "Tool to connect",
  addressLabel: "Address with your code",
} as const;

/** "Ed Ito, Mia Sol and 3 more" */
export function shortList(names: readonly string[], max = 6): string {
  return names.length <= max
    ? names.join(", ")
    : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
