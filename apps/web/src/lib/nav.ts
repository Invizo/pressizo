/**
 * The Studio navigation. Every entry must have a real page (nav.test.ts checks this).
 * Pages whose feature is built in a later task show an honest "not built yet" page that names the task.
 */
import { CALENDAR_PERMISSIONS } from "@studio/core/calendar/access";
import type { Permission } from "@studio/core/rbac/permissions";

export type NavIcon =
  | "home"
  | "tasks"
  | "docs"
  | "posts"
  | "social"
  | "files"
  | "categories"
  | "compose"
  | "calendar"
  | "queue"
  | "plan"
  | "accounts"
  | "integrations"
  | "api"
  | "tools"
  | "team"
  | "activity"
  | "settings";

export type NavItem = {
  href: string;
  label: string;
  /** Which drawn glyph stands beside the label, and alone in the collapsed sidebar. */
  icon: NavIcon;
  /** What the page is for, used by the placeholder page and the command palette. */
  summary: string;
  /** The page is for members holding at least one of these permissions; absent means every signed-in member. */
  anyOf?: readonly Permission[];
  /** The task in openspec tasks.md that builds this page; absent for pages that are built. */
  builtIn?: string;
};

/** A page opened from another page, so it has no place in the sidebar. The command palette lists it. */
export type InnerPage = Omit<NavItem, "icon" | "builtIn">;

export type NavGroup = { label: string | null; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: null,
    items: [
      {
        href: "/",
        label: "Home",
        icon: "home",
        summary: "What needs attention today and how posts are doing.",
      },
    ],
  },
  {
    label: "Work",
    items: [
      {
        href: "/tasks",
        anyOf: ["marketing.tasks"],
        label: "Tasks",
        icon: "tasks",
        summary: "What is to do, for whom and by when, in the projects of clients and your own.",
      },
      {
        href: "/docs",
        anyOf: ["marketing.docs"],
        label: "Docs",
        icon: "docs",
        summary: "Plans, briefs, notes and guides of the team, written together.",
      },
    ],
  },
  {
    // For blog and social posts alike, so it stands before both groups and in neither.
    label: "Planning",
    items: [
      {
        href: "/plan",
        anyOf: ["social.draft", "blog.write"],
        label: "Content plan",
        icon: "plan",
        summary: "Blog and social posts to write, as a board by quarter, a list or a year, for each app.",
      },
      {
        href: "/calendar",
        anyOf: CALENDAR_PERMISSIONS,
        label: "Calendar",
        icon: "calendar",
        summary: "Blog and social posts by day, week and month.",
      },
      {
        href: "/files",
        anyOf: ["blog.view"],
        label: "Files",
        icon: "files",
        summary: "Images and videos used in posts, with where each one is used.",
        builtIn: "11.4",
      },
    ],
  },
  {
    label: "Blog",
    items: [
      {
        href: "/posts",
        anyOf: ["blog.view"],
        label: "Posts",
        icon: "posts",
        summary: "Write, review and publish blog posts for each app, with the drafts and the trash.",
      },
      {
        href: "/categories",
        anyOf: ["blog.categories"],
        label: "Categories",
        icon: "categories",
        summary: "The categories and tags of each website, for sorting its posts.",
      },
    ],
  },
  {
    label: "Social",
    items: [
      {
        href: "/social-posts",
        anyOf: ["social.draft"],
        label: "Social posts",
        icon: "social",
        summary:
          "Every social post with its status: drafts, what is scheduled, what went out where, and what failed.",
      },
      {
        href: "/compose",
        anyOf: ["social.draft"],
        label: "Compose",
        icon: "compose",
        summary: "Write a social post once, adjust it per network and send or schedule it.",
      },
      {
        href: "/queue",
        anyOf: ["social.draft", "social.schedule", "social.approve", "social.accounts"],
        label: "Queue",
        icon: "queue",
        summary: "Social posts waiting for approval or a send time.",
      },
      {
        href: "/accounts",
        anyOf: ["social.accounts"],
        label: "Accounts",
        icon: "accounts",
        summary: "The social accounts the Studio posts to.",
      },
    ],
  },
  {
    label: "Workspace",
    items: [
      {
        href: "/integrations",
        anyOf: ["workspace.github", "workspace.apps"],
        label: "Integrations",
        icon: "integrations",
        summary: "Where posts are stored, GitHub, and which apps have a blog.",
        builtIn: "10.6",
      },
      {
        href: "/developers/api",
        label: "API",
        icon: "api",
        summary: "Keys for your website and access tokens for scripts, and how to use them.",
      },
      {
        href: "/developers/mcp",
        label: "MCP",
        icon: "tools",
        summary: "Connect Claude, ChatGPT and other AI tools to the Studio, and end their access.",
      },
      {
        href: "/team",
        anyOf: ["workspace.members", "workspace.roles"],
        label: "Team",
        icon: "team",
        summary: "Members, invites and what each role is allowed to do.",
      },
      {
        href: "/activity",
        anyOf: ["workspace.activity"],
        label: "Activity",
        icon: "activity",
        summary: "A record of who did what, newest first.",
        builtIn: "8.1",
      },
      {
        href: "/settings",
        label: "Settings",
        icon: "settings",
        summary: "Your account and the browsers signed in as you.",
      },
    ],
  },
];

export const INNER_PAGES: InnerPage[] = [
  {
    href: "/tasks/projects",
    anyOf: ["marketing.tasks"],
    label: "Projects",
    summary: "Every project with how far it is, what is late and what comes next.",
  },
  {
    href: "/settings/backup",
    anyOf: ["workspace.setup"],
    label: "Backup",
    summary: "Backups of the Studio: when they run, where they go, and how to bring one back.",
  },
  {
    href: "/team/roles",
    anyOf: ["workspace.roles"],
    label: "Roles",
    summary: "What each role is allowed to do.",
  },
  {
    href: "/plan/skills",
    anyOf: ["social.draft", "blog.write"],
    label: "Writing skills",
    summary: "Saved instructions that AI writing help follows when it drafts a planned post.",
  },
  {
    href: "/plan/autopilot",
    anyOf: ["social.draft"],
    label: "Autopilot",
    summary:
      "Planned ideas written as social posts by themselves: for which apps, to which accounts, and when.",
  },
];

export function allNavItems(): NavItem[] {
  return NAV_GROUPS.flatMap((g) => g.items);
}

/** The sidebar pages, then the inner ones. */
export const allPages = (): InnerPage[] => [...allNavItems(), ...INNER_PAGES];

/** The nav item that owns a path, so nested pages keep their parent marked as current. */
export function currentNavItem(pathname: string): NavItem | undefined {
  const items = allNavItems();
  return (
    items.find((i) => i.href === pathname) ??
    items.find((i) => i.href !== "/" && pathname.startsWith(`${i.href}/`))
  );
}

/** Whether a member holding these permissions is shown the page and may open it. */
export function navItemAllowed(item: InnerPage, permissions: readonly string[]): boolean {
  return !item.anyOf || item.anyOf.some((p) => permissions.includes(p));
}

/** Every page a member with these permissions may open. */
export function visibleHrefs(permissions: readonly string[]): string[] {
  return allPages()
    .filter((i) => navItemAllowed(i, permissions))
    .map((i) => i.href);
}
