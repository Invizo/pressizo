/** What a connected tool may be allowed to do. Kept free of server code, so the pages can use it. */
export const TOOL_SCOPES = ["read", "write", "publish"] as const;
export type ToolScope = (typeof TOOL_SCOPES)[number];

/** Each scope in plain words, for the consent page, the token form and the lists. */
export const SCOPE_TEXT: Record<ToolScope, { label: string; description: string }> = {
  read: {
    label: "Read",
    description: "See posts, the calendar, the plan, files, numbers and activity that you can see.",
  },
  write: {
    label: "Write drafts",
    description:
      "Create and change drafts, ideas, writing skills and files. Nothing of this is visible on the site.",
  },
  publish: {
    label: "Publish",
    description:
      "Change what the public sees: show, schedule and hide posts, change or delete visible posts, and send social posts.",
  },
};

export const isToolScope = (value: unknown): value is ToolScope =>
  typeof value === "string" && (TOOL_SCOPES as readonly string[]).includes(value);

/** Keeps the known scopes, once each, in a fixed order. */
export const cleanScopes = (values: readonly unknown[]): ToolScope[] =>
  TOOL_SCOPES.filter((scope) => values.includes(scope));
