/** Words on the Posts pages. */
export const blogText = {
  title: "Posts",
  deniedTitle: "You don't have access to this page",
  searchLabel: "Search posts",
  searchPlaceholder: "Title or address",
  appLabel: "App",
  allApps: "All apps",
  statusLabel: "Status",
  allStatuses: "Any status",
  authorLabel: "Author",
  allAuthors: "Any author",
  apply: "Apply filters",
  clear: "Clear filters",
  write: "Write a post",
  writing: "Opening the editor...",
  writeFailed: "The editor could not be opened. Try again.",
  writeOffline: "The Studio could not be reached. Check your connection and try again.",
  statuses: {
    hidden: "Hidden",
    in_review: "In review",
    scheduled: "Scheduled",
    visible: "Visible",
    failed: "Failed to publish",
  },
  untitled: "Untitled post",
  by: (name: string) => (name ? `by ${name}` : "author unknown"),
  postDate: (d: string) => `Post date ${d}`,
  changed: (when: string) => `Changed ${when}`,
  scheduledFor: (when: string) => `Scheduled for ${when}`,
  showing: (from: number, to: number, total: number) => `Showing ${from} to ${to} of ${total}`,
  previous: "Previous page",
  next: "Next page",
  tabsLabel: "Posts by status",
  allTab: "All",
  tableLabel: "Posts",
  columns: {
    title: "Post",
    status: "Status",
    app: "App",
    author: "Author",
    date: "Date",
    updated: "Changed",
  },
  unknownAuthor: "Unknown",
  sortLabel: "Sort",
  sorts: {
    "updated-desc": "Changed, newest first",
    "updated-asc": "Changed, oldest first",
    "date-desc": "Date, latest first",
    "date-asc": "Date, earliest first",
    "title-asc": "Post, A to Z",
    "title-desc": "Post, Z to A",
  },
  pagesLabel: "Pages of posts",
  selectAll: "Select all posts on this page",
  select: (title: string) => `Select ${title}`,
  selected: (n: number) => `${n} selected`,
  bulkLabel: "Actions for the selected posts",
  bulk: {
    visible: {
      button: "Make visible",
      title: (n: number) => (n === 1 ? "Make this post visible?" : `Make ${n} posts visible?`),
      /** `site` is null when posts are kept in the Studio. */
      body: (site: string | null) =>
        site === null
          ? "Each post is saved with the text now in its editor, including changes nobody has saved yet. A scheduled post becomes visible now instead of at its time."
          : `Each post is committed with the text now in its editor, including changes nobody has saved yet. A scheduled post goes out now instead of at its time. The posts go live on ${site} after the next site deploy.`,
      doing: (at: number, n: number) => `Making visible, ${at} of ${n}...`,
      done: (n: number) => (n === 1 ? "1 post is now visible" : `${n} posts are now visible`),
    },
    hidden: {
      button: "Hide",
      title: (n: number) => (n === 1 ? "Hide this post?" : `Hide ${n} posts?`),
      body: (site: string | null) =>
        site === null
          ? "Each post is saved as hidden again, with the text now in its editor."
          : `Each post is committed as a draft again. The posts leave ${site} after the next site deploy.`,
      doing: (at: number, n: number) => `Hiding, ${at} of ${n}...`,
      done: (n: number) => (n === 1 ? "1 post is now hidden" : `${n} posts are now hidden`),
    },
    cancel_schedule: {
      button: "Cancel schedule",
      title: (n: number) => (n === 1 ? "Cancel this post's schedule?" : `Cancel the schedule of ${n} posts?`),
      body: () =>
        "The posts stay in the Studio as hidden and do not go out by themselves. Their times are not kept.",
      doing: (at: number, n: number) => `Cancelling, ${at} of ${n}...`,
      done: (n: number) => (n === 1 ? "1 schedule cancelled" : `${n} schedules cancelled`),
    },
  },
  bulkSkipped: (n: number) =>
    n === 1
      ? "1 selected post is left as it is, because this does not apply to its status."
      : `${n} selected posts are left as they are, because this does not apply to their status.`,
  bulkFailedTitle: (failed: number, n: number) => `${failed} of ${n} could not be changed`,
  bulkFailedBody: "The other posts were changed. These were left as they were:",
  bulkFailedAll: "Nothing was changed:",
  bulkFailedOne: "The Studio could not do that.",
  bulkOffline: "The Studio could not be reached.",
  bulkCancel: "Cancel",
  bulkClose: "Close",
  noAppsTitle: "No app has its blog switched on",
  noAppsBodyAdmin: "Turn the blog on for an app on the Integrations page, then its posts appear here.",
  noAppsBody:
    "The blog is off for the apps you can reach. Ask a member who manages apps to switch it on for the apps you write for.",
  emptyTitle: "No posts yet",
  emptyBodyCan: "Nobody has written a post for these apps yet. Write the first one.",
  emptyBodyCannot: "Nobody has written a post for the apps you can reach yet.",
  noMatchTitle: "No posts match",
  noMatchBody: "Nothing fits the search and filters you chose. Clear them to see every post you can reach.",
  drafts: {
    title: "Drafts",
    emptyTitle: "No drafts",
    emptyBodyCan: "A post you start is listed here until it is sent for review, scheduled or made visible.",
    emptyBodyCannot: "Posts that are hidden from the site are listed here. The apps you can reach have none.",
    noMatchTitle: "No drafts match",
    noMatchBody:
      "Nothing fits the search and filters you chose. Clear them to see every draft you can reach.",
  },
  loadError:
    "The posts could not be read from the database. Try again; if it keeps failing, check the Studio's health page.",
} as const;
