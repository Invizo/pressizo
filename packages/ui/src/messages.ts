/**
 * Shared interface text. Plain, specific and short; buttons name the action; no em dashes.
 * Screens add their own words for their own content, but anything reused lives here.
 */
export const messages = {
  actions: {
    retry: "Try again",
    dismiss: "Dismiss",
    closeDialog: "Close dialog",
    openIntegrations: "Open Integrations",
    collapseSidebar: "Collapse sidebar",
    expandSidebar: "Expand sidebar",
  },

  states: {
    loading: (what: string) => `Loading ${what}`,
    loadFailed: (what: string) => `The ${what} could not be loaded.`,
    loadFailedNoReason:
      "No reason was reported. Try again in a moment. If it keeps failing, ask an Owner to check the Studio.",
    loadFailedReason: (reason: string) => reason,
    deniedTitle: (what: string) => `You can't open ${what}`,
    deniedBody: (permission: string) =>
      `It needs the "${permission}" permission. An Owner or Admin can change that on the Roles page.`,
    emptyFiltered: "Nothing matches these filters. Clear a filter or change the search words.",
  },

  success: {
    saved: (what: string) => `${what} saved.`,
    loadedAgain: (what: string) => `${what} loaded.`,
    copied: "Copied to the clipboard.",
  },

  shell: {
    skipToContent: "Skip to content",
    menu: "Menu",
    menuTitle: "Menu",
    studioNav: "Studio",
    searchOrJump: "Search or jump to",
    searchPlaceholder: "A page, or words of a task, a doc or a post",
    searchEmpty: "Nothing matches. Try a page name such as Posts or Team.",
    searching: "Searching docs and posts",
    searchFailed: "Docs and posts could not be searched. Pages still work.",
    found: "Docs and posts",
    foundKinds: { project: "Project", task: "Task", doc: "Doc", blog: "Blog post", social: "Social post" },
    goTo: "Go to",
    themeLabel: (current: string) => `Theme: ${current}`,
    themeLight: "Light",
    themeDark: "Dark",
    themeSystem: "System",
    appLabel: (name: string) => `App: ${name}`,
    allApps: "All apps",
    showContentFor: "Shown on Posts, Calendar, Content plan, Integrations, API, MCP and Home",
    noApps: "No apps yet. They appear here after GitHub is connected.",
    addApp: "Add new app",
    addAppElsewhere:
      "Apps can be added by name while posts are stored on your own server. With GitHub they come from your repository: add the app to your site there, then choose Refresh apps and posts on Integrations.",
    accountMenu: (email: string) => `Account: ${email}`,
    accountSettings: "Profile and settings",
    signOut: "Sign out",
  },

  notBuilt: {
    title: "Not built yet",
    body: (summary: string, page: string, task: string) =>
      `${summary} The ${page} page is built in task ${task} of the build plan, so there is nothing to show or do here yet.`,
  },
} as const;
