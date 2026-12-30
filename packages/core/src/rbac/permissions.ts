/** The permission set from specs/access-control. Keys are stored in roles.permissions. */
export const PERMISSION_GROUPS = [
  {
    label: "Blog",
    permissions: [
      {
        key: "blog.view",
        label: "View posts and files",
        description: "See blog posts, their history and the file library.",
      },
      {
        key: "blog.write",
        label: "Write and save hidden posts",
        description: "Create posts and save changes while they are hidden from the site.",
      },
      {
        key: "blog.publish",
        label: "Publish, schedule and edit live posts",
        description:
          "Put posts on the site, set a time for them to appear and change posts that are already live.",
      },
      {
        key: "blog.delete",
        label: "Delete posts",
        description: "Remove posts from the site and the Studio.",
      },
      {
        key: "blog.upload",
        label: "Upload files",
        description: "Add images and videos to the file library.",
      },
      {
        key: "blog.categories",
        label: "Manage categories and tags",
        description: "Add, rename and remove the categories and tags of a website.",
      },
    ],
  },
  {
    label: "Social",
    permissions: [
      {
        key: "social.draft",
        label: "Write and save drafts",
        description: "Write social posts and save them as drafts or send them for approval.",
      },
      {
        key: "social.schedule",
        label: "Schedule without approval",
        description: "Put social posts straight into the queue without anyone approving them.",
      },
      {
        key: "social.approve",
        label: "Approve or send back",
        description: "Approve social posts that are waiting, or send them back with a note.",
      },
      {
        key: "social.accounts",
        label: "Connect and manage accounts",
        description:
          "Connect social accounts, reconnect them, change their posting times and pause their queues.",
      },
    ],
  },
  {
    label: "Work",
    permissions: [
      {
        key: "marketing.tasks",
        label: "Work on tasks",
        description:
          "See the projects of their apps, and create, change, comment on and delete the tasks in them.",
      },
      {
        key: "marketing.docs",
        label: "See and write docs",
        description:
          "Read and write the docs and tables of the team, comment on them, and keep docs only for themselves.",
      },
      {
        key: "marketing.manage",
        label: "Manage projects and lock docs",
        description:
          "Create, rename and archive projects and change their states. Lock a doc of the team so that nobody changes it, and open it again.",
      },
    ],
  },
  {
    label: "Workspace",
    permissions: [
      {
        key: "workspace.apps",
        label: "Turn blog or social on or off per app",
        description: "Choose which apps use the blog and which use social posting.",
      },
      {
        key: "workspace.github",
        label: "Connect GitHub and choose the repository",
        description: "Connect the GitHub App and pick the repository and branch the blog is saved to.",
      },
      {
        key: "workspace.members",
        label: "Invite and remove people",
        description: "Invite people, change their role and apps, and suspend or remove them.",
      },
      {
        key: "workspace.roles",
        label: "Manage roles",
        description: "Create, change and delete custom roles, and preview the Studio as a role.",
      },
      {
        key: "workspace.activity",
        label: "View the activity log",
        description: "See who did what and when.",
      },
      {
        key: "workspace.analytics",
        label: "View analytics",
        description: "See blog traffic, post results and follower counts.",
      },
      {
        key: "ai.use",
        label: "Use AI writing help",
        description:
          "Ask for a draft, a rewrite or a shorter version of text they are writing, or for a cover picture for a post. Ask the assistant, which can do only what their role allows. It works with the AI provider that is connected for the team.",
      },
      {
        key: "ai.connect",
        label: "Connect AI providers",
        description:
          "Connect an AI provider with a key of their own, share it with the team and choose the model the team writes with.",
      },
      {
        key: "workspace.tools",
        label: "Manage connections",
        description:
          "See, create, change, pause and end the API and MCP connections of other members. Those of an Owner only an Owner can change.",
      },
      {
        key: "workspace.setup",
        label: "Set up connections",
        description:
          "Create the GitHub App and enter each network's developer app values. Always Owner only and never given to another role.",
      },
    ],
  },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]["permissions"][number]["key"];

export const PERMISSIONS: readonly Permission[] = PERMISSION_GROUPS.flatMap((g) =>
  g.permissions.map((p) => p.key),
);

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** Held only by the Owner role. The role editor and the role routes refuse to add these to any other role. */
export const LOCKED_PERMISSIONS: readonly Permission[] = ["workspace.setup"];

export type BuiltInRoleKey = "owner" | "admin" | "editor" | "writer" | "social_manager" | "viewer";

const blogAll: Permission[] = [
  "blog.view",
  "blog.write",
  "blog.publish",
  "blog.delete",
  "blog.upload",
  "blog.categories",
];
const socialAll: Permission[] = ["social.draft", "social.schedule", "social.approve", "social.accounts"];

/**
 * Starting roles, created on first start. Only Owner is fixed (always every permission); the rest
 * are ordinary roles that can be edited and deleted. What only an Owner may do to Owners and
 * Admins (invite, change, suspend, remove) is a membership rule.
 */
export const BUILT_IN_ROLES: readonly {
  key: BuiltInRoleKey;
  name: string;
  permissions: readonly Permission[];
}[] = [
  { key: "owner", name: "Owner", permissions: PERMISSIONS },
  { key: "admin", name: "Admin", permissions: PERMISSIONS.filter((p) => !LOCKED_PERMISSIONS.includes(p)) },
  {
    key: "editor",
    name: "Editor",
    permissions: [
      ...blogAll,
      "social.draft",
      "social.schedule",
      "social.approve",
      "marketing.tasks",
      "marketing.docs",
      "workspace.analytics",
      "ai.use",
    ],
  },
  {
    key: "writer",
    name: "Writer",
    permissions: [
      "blog.view",
      "blog.write",
      "blog.upload",
      "social.draft",
      "marketing.tasks",
      "marketing.docs",
      "ai.use",
    ],
  },
  {
    key: "social_manager",
    name: "Social manager",
    permissions: [
      ...socialAll,
      "blog.view",
      "marketing.tasks",
      "marketing.docs",
      "workspace.analytics",
      "ai.use",
    ],
  },
  { key: "viewer", name: "Viewer", permissions: ["blog.view", "workspace.analytics"] },
];

export type PermissionInfo = { key: Permission; label: string; description: string };

export const PERMISSION_INFO: readonly PermissionInfo[] = PERMISSION_GROUPS.flatMap(
  (g) => g.permissions as readonly PermissionInfo[],
);
