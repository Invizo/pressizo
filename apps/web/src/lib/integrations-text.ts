import { ownerActionsPointer } from "@studio/core/owner-actions";

/** Words on the Integrations page. */
export const integrationsText = {
  title: "Integrations",
  deniedTitle: "You don't have access to this page",
  intro: "Where the blog is saved, and which sites and products use the blog and social posting.",
  githubHeading: "GitHub",
  appsHeading: "Your sites and products",
  appsIntro:
    "What you write for, such as your website or a product. Posts, social accounts and website keys each belong to one of them. Elsewhere in the Studio it is called an app.",
  notConfiguredTitle: "GitHub is not set up yet",
  adminSummary: "For the person who runs the server",
  notConfiguredBody: `Prefer server settings? Set GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET, GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET instead. Those values win over a setup stored in the Studio. ${ownerActionsPointer("github")}`,
  connectGithub: "Connect with GitHub",
  connectOnce:
    "The first time, GitHub asks you to create an App for this Studio on your own account. Keep the suggested name and press Create GitHub App. On the next page you choose your account or an organization, and its repositories.",
  creating: "Opening GitHub",
  createLocalNote:
    "This Studio runs on a local address, so GitHub cannot send it messages. The App is created without a webhook, and changes made directly on GitHub appear after you choose Refresh apps and posts.",
  createOwnerOnly:
    "An Owner must set up GitHub first. Ask an Owner to open this page and choose Connect with GitHub.",
  unreadableTitle: "The saved GitHub setup cannot be read",
  unreadableBody:
    "The Studio's encryption key changed after the setup was saved. Choose Connect with GitHub to set it up again, or set the GitHub App values in the server's settings.",
  mapLabel: "How posts reach the blog",
  mapState: { done: "ready", next: "this step", later: "later" },
  mapStudio: "Pressizo",
  mapStudioDetail: "You write here",
  mapRepository: "Blog repository",
  mapRepositoryLater: "Chosen on GitHub",
  mapRepositoryNext: "Not chosen yet",
  mapRepositoryLost: (repository: string) => `${repository}, no access`,
  mapGithubNext: "Connect it here",
  mapGithubSetUp: "Set up",
  mapGithubReady: (first: string, more: number) => (more > 0 ? `${first} and ${more} more` : first),
  mapRepositoryWaiting: "Waiting for approval",
  mapOwnerConnects: "An Owner connects it",
  appFact: "GitHub App",
  appSetByServer: "Set by the server",
  appStored: (slug: string, when: string | null) =>
    `${slug}, created in the Studio${when ? ` on ${when}` : ""}`,
  webhookOffNote:
    "The App's webhook is off because the Studio runs on a local address. Changes made directly on GitHub appear after you choose Refresh apps and posts.",
  removeStored: "Remove stored setup",
  removeTitle: "Remove the stored GitHub App setup?",
  removeBody:
    "The Studio forgets the App's saved details. The App stays on GitHub until you delete it there. This page then offers to create a new one.",
  removed: "The stored GitHub setup was removed.",
  noneTitle: "No repository is connected",
  noneBody:
    "On GitHub you choose your account or an organization, and the repositories the Studio may use. Then you pick the repository and branch here. Posts cannot be saved until this is done.",
  noneWithAccounts:
    "Approve an account, then choose its repository and branch. Posts cannot be saved until this is done.",
  noneApproved: "Choose the repository and branch below. Posts cannot be saved until this is done.",
  noneNoPermission: "An Owner or Admin can connect GitHub. Posts cannot be saved until they do.",
  addAccount: "Add another account or organization",
  findAccounts: "Find accounts that already have the App",
  privateAppHelp:
    "GitHub does not offer your organization? Then this App is private. Make it public in its settings on GitHub (Advanced, Make public), or remove the stored setup and connect again.",
  clientMissing:
    "No account can be added, because the App's client ID and client secret are missing. The Studio needs them to check on GitHub that an installation is yours. Set GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET on the server.",
  accountsHeading: "GitHub accounts",
  accountsBody: "The Studio reads and writes only in accounts that an Owner approved here.",
  accountOrganization: "Organization",
  accountPersonal: "Personal account",
  accountPending: "Waiting for approval",
  accountApproved: "Approved",
  accountSuspended: "Suspended on GitHub",
  accountInUse: "Its repository is connected",
  accountOwnerOnly: "An Owner must approve this account before the Studio uses it.",
  accountSuspendedHelp: "Unsuspend the App in this account's GitHub settings to use it again.",
  approve: "Approve",
  approving: "Approving",
  approved: (account: string) => `${account} is approved.`,
  decline: "Decline",
  declined: (account: string) => `${account} was declined. The App is still installed on GitHub.`,
  removeAccount: "Remove",
  removeAccountTitle: (account: string) => `Remove ${account} from the Studio?`,
  removeAccountBody:
    "The Studio stops listing this account's repositories and ignores messages from it. The App stays installed on GitHub until someone uninstalls it there.",
  removedAccount: (account: string) => `${account} was removed from the Studio.`,
  chooseTitle: "Choose the repository and branch",
  chooseBody: "Pick where posts are saved.",
  accountLabel: "Account",
  manageAccounts: "Manage accounts",
  repositoryLabel: "Repository",
  searchPlaceholder: "Search by name",
  repositoryPrivate: "Private",
  repositoryPublic: "Public",
  repositoryChanged: (when: string) => `Changed ${when}`,
  repositoryUnchanged: "No changes yet",
  repositoriesLoading: (account: string) => `Reading the repositories of ${account} from GitHub`,
  repositoriesShown: (shown: number, total: number) =>
    shown < total
      ? `The ${shown} last changed of ${total} repositories. Search to find the others.`
      : `${total} ${total === 1 ? "repository" : "repositories"}.`,
  notInList: "Not in the list? Give the App access to it under Manage accounts.",
  noMatch: (account: string, search: string) => `No repository of ${account} has "${search}" in its name.`,
  tryAgain: "Try again",
  branchLabel: "Branch",
  branchesLoading: "Reading the branches from GitHub",
  branchesFailed:
    "The other branches could not be read. You can connect the default branch and change it later.",
  noRepositories: (account: string) =>
    `The App has no repository on ${account}. Open Manage accounts in the account list and add one on GitHub.`,
  repositoriesFailed: (account: string, message: string) =>
    `The repositories of ${account} could not be read. ${message}`,
  connect: "Connect this repository",
  connecting: "Connecting",
  connected: (repo: string) => `Connected to ${repo}. Apps and posts were read from it.`,
  connectedNotRead: (repo: string) => `Connected to ${repo}. No posts were read yet.`,
  repositoryFact: "Repository",
  branchFact: "Branch",
  lastCheckFact: "Last successful check",
  neverChecked: "Not checked yet",
  statusConnected: "Connected",
  statusDisconnected: "Disconnected",
  statusError: "Needs attention",
  statusNone: "Not connected",
  disconnectedBody:
    "The App was uninstalled or lost access to the repository. Saving posts is turned off until an Owner connects again.",
  checkAgain: "Check again",
  checking: "Checking",
  branchChangeLabel: "Save posts to another branch",
  changeBranch: "Change branch",
  branchChanged: (branch: string) => `Posts are now saved to ${branch}.`,
  refresh: "Refresh apps and posts",
  refreshing: "Refreshing",
  refreshed: (apps: number | null, imported: number) =>
    `${apps === null ? "Apps could not be read." : `${apps} ${apps === 1 ? "app" : "apps"} on the site.`} ${imported} ${imported === 1 ? "post" : "posts"} added or updated.`,
  disconnect: "Disconnect repository",
  disconnectTitle: "Disconnect this repository?",
  disconnectBody:
    "The Studio stops saving to it. Posts already imported stay in the Studio. The App stays installed on GitHub until someone uninstalls it there.",
  disconnected: "The repository was disconnected.",
  cancel: "Cancel",
  appsEmptyTitle: "Nothing here yet",
  appsEmptyUndecided:
    "Choose above where posts are stored. Then you add your site here, or it is read from GitHub.",
  appsEmptyBody: "They come from the repository. Connect with GitHub and set up your site to read them.",
  appsEmptyNoPermission: "They appear here once an Owner or Admin connects GitHub.",
  appsError: (message: string) =>
    `The site's app list could not be read: ${message} The last known apps are shown.`,
  appsCheckedAt: (when: string) => `Last read ${when}`,
  appBlog: "Blog",
  appSocial: "Social",
  appBlogHelp: "Write and publish posts for this app.",
  appSocialHelp: "Post and schedule on its connected accounts.",
  appsEmptySwitches: "Each one then gets two switches:",
  appGone: "No longer on the site",
  appSwitchedOn: (name: string, what: string) => `${what} is on for ${name}.`,
  appSwitchedOff: (name: string, what: string) => `${what} is off for ${name}.`,
  terms: "Categories and tags",
  termsEdit: "Edit",
  termsView: "View",
  termsEditLabel: (name: string) => `Edit the categories and tags of ${name}`,
  termsViewLabel: (name: string) => `View the categories and tags of ${name}`,
  termsTitle: (name: string) => `Categories and tags of ${name}`,
  termsBody:
    "This list belongs to this site only. Posts that are already written keep their words when you rename or remove one here.",
  termsInEditor: "The post editor offers this list when posts are kept in the Studio.",
  termsNone: "None yet",
  termsDone: "Done",
  termRename: "Rename",
  termRenameLabel: (name: string) => `Rename ${name}`,
  termNewName: (name: string) => `New name for ${name}`,
  termSave: "Save",
  termRemove: "Remove",
  termAdded: (name: string) => `${name} was added.`,
  termRenamed: (from: string, to: string) => `${from} is now ${to}.`,
  termRemoved: (name: string) => `${name} was removed.`,
  category: {
    heading: "Categories",
    count: (n: number) => (n === 1 ? "1 category" : `${n} categories`),
    field: "New category",
    add: "Add category",
    empty: "No categories yet. A post has one category, the main subject it belongs to.",
  },
  tag: {
    heading: "Tags",
    count: (n: number) => (n === 1 ? "1 tag" : `${n} tags`),
    field: "New tag",
    add: "Add tag",
    empty: "No tags yet. A post can have several, for the smaller subjects in it.",
  },
  removeApp: "Remove",
  removeAppLabel: (name: string) => `Remove ${name}`,
  removeAppTitle: (name: string) => `Remove ${name}?`,
  removeAppBody: (name: string) =>
    `${name} leaves every list and menu. It holds no posts, accounts, ideas or files. What was done with it stays in Activity.`,
  removeAppBack: "Add it again under the same name to bring it back.",
  removingApp: "Removing",
  appRemoved: (name: string) => `${name} was removed.`,
  keptTitle: (name: string) => `${name} cannot be removed yet`,
  keptBody: "It still holds this. Move or delete it first, so nothing gets lost.",
  keptSwitches: (name: string) => `To stop using ${name} for now, turn Blog and Social off.`,
  keepApp: (name: string) => `Keep ${name}`,
  holdings: {
    posts: "Blog posts",
    opened: "Empty posts opened within the last hour",
    files: "Files",
    ideas: "Ideas",
    skills: "Writing skills",
    accounts: "Connected accounts",
    keys: "Website keys",
  },
  appsHelp: "A new app starts with blog and social off. Turn on what each app uses.",
  appsReadOnly: "You can see these switches but not change them.",
  skippedHeading: "Files that could not be imported",
  skippedBody: "These files are in the repository but are not valid posts. They are left alone.",
  failed: "That did not work. Try again.",
} as const;

/** What a return from GitHub to /api/github/callback led to, as `?github=<outcome>` on the Integrations page. */
export const INSTALL_OUTCOMES = {
  approved: {
    tone: "ok",
    text: "GitHub confirmed the installation. The account is approved, because an Owner chose it.",
  },
  added: {
    tone: "ok",
    text: "GitHub confirmed the installation. An Owner must approve an account below before the Studio uses it.",
  },
  known: { tone: "ok", text: "GitHub confirmed the installation. Its account is already in the list below." },
  none: {
    tone: "ok",
    text: "GitHub knows no other account that has the App and that you can access. To install it on one, choose it on GitHub's page.",
  },
  requested: {
    tone: "ok",
    text: "GitHub asked the organization's owners to install the App. After they have done it, connect again from here.",
  },
  state: {
    tone: "crit",
    text: "The GitHub link has expired or belongs to someone else, so nothing was added. Start again from here.",
  },
  denied: {
    tone: "crit",
    text: "The sign-in on GitHub was cancelled, so nothing was added. The Studio needs it to check that the installation is yours.",
  },
  client: {
    tone: "crit",
    text: "Nothing was added, because the App's client ID or client secret is missing or wrong. The person who runs the server can set GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET.",
  },
  unavailable: {
    tone: "crit",
    text: "GitHub did not answer as expected, so nothing was added. Try again in a minute.",
  },
  no_access: {
    tone: "crit",
    text: "Your GitHub account has no access to that installation, so nothing was added.",
  },
} as const satisfies Record<string, { tone: "ok" | "crit"; text: string }>;

export type InstallOutcome = keyof typeof INSTALL_OUTCOMES;

export const installOutcome = (code: string | undefined) =>
  code && Object.hasOwn(INSTALL_OUTCOMES, code) ? INSTALL_OUTCOMES[code as InstallOutcome] : null;
