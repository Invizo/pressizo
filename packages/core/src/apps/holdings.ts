/** What an app can hold. `opened`: new posts that are still empty, and may be open in somebody's editor. */
export const HOLDINGS = [
  "posts",
  "opened",
  "files",
  "ideas",
  "skills",
  "accounts",
  "keys",
  "projects",
] as const;
export type Holding = { kind: (typeof HOLDINGS)[number]; count: number };
