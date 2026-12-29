/** What a connected tool may be allowed to do. Kept free of server code, so the pages can use it. */
export const TOOL_SCOPES = ["read", "write", "publish", "docs"] as const;
export type ToolScope = (typeof TOOL_SCOPES)[number];

/**
 * Scopes for one kind of content that nobody meant when they allowed a tool to read posts. An operation on it needs
 * this scope, and `write` as well when it changes something.
 */
export type DataScope = Extract<ToolScope, "docs">;
/** What an operation does with whatever it is about. */
export type ActionScope = Exclude<ToolScope, DataScope>;
/** What a tool must have for an operation. Content with its own scope can be read with that one alone. */
export const neededScopes = ({ scope, data }: { scope: ActionScope; data?: DataScope }): ToolScope[] =>
  !data ? [scope] : scope === "read" ? [data] : [data, scope];

/** Each scope in plain words, for the consent page, the token form and the lists. */
export const SCOPE_TEXT: Record<ToolScope, { label: string; description: string }> = {
  read: {
    label: "Read",
    description:
      "See posts, the calendar, the plan, projects and tasks, files, numbers and activity that you can see.",
  },
  write: {
    label: "Write drafts",
    description:
      "Create and change drafts, ideas, projects, tasks, writing skills and files. Nothing of this is visible on the site.",
  },
  publish: {
    label: "Publish",
    description:
      "Change what the public sees: show, schedule and hide posts, change or delete visible posts, and send social posts.",
  },
  docs: {
    label: "Docs",
    description:
      'Read the docs and tables of the team, and with "Write drafts" also write, move, delete and comment on them. Never a doc that you keep for yourself.',
  },
};

export const isToolScope = (value: unknown): value is ToolScope =>
  typeof value === "string" && (TOOL_SCOPES as readonly string[]).includes(value);

/** Keeps the known scopes, once each, in a fixed order. */
export const cleanScopes = (values: readonly unknown[]): ToolScope[] =>
  TOOL_SCOPES.filter((scope) => values.includes(scope));
