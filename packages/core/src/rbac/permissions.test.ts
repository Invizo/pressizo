import { describe, expect, it } from "vitest";
import {
  BUILT_IN_ROLES,
  LOCKED_PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_INFO,
  PERMISSIONS,
  type Permission,
} from "./permissions";

/**
 * Transcribed by hand from specs/access-control "Permission set" and "Built-in roles".
 * If either side changes, this table must be changed on purpose.
 */
const B = {
  view: "blog.view",
  write: "blog.write",
  publish: "blog.publish",
  del: "blog.delete",
  upload: "blog.upload",
  categories: "blog.categories",
} as const;
const S = {
  draft: "social.draft",
  schedule: "social.schedule",
  approve: "social.approve",
  accounts: "social.accounts",
} as const;
const M = { tasks: "marketing.tasks", docs: "marketing.docs", manage: "marketing.manage" } as const;
const W = {
  apps: "workspace.apps",
  github: "workspace.github",
  people: "workspace.members",
  roles: "workspace.roles",
  activity: "workspace.activity",
  analytics: "workspace.analytics",
  ai: "ai.use",
  connectAi: "ai.connect",
  tools: "workspace.tools",
  setup: "workspace.setup",
} as const;

const ALL = [...Object.values(B), ...Object.values(S), ...Object.values(M), ...Object.values(W)];

const specMatrix: Record<string, { name: string; permissions: readonly string[] }> = {
  owner: { name: "Owner", permissions: ALL },
  // "all except Set up connections"; what only an Owner may do to Owners is a membership rule.
  admin: { name: "Admin", permissions: ALL.filter((p) => p !== W.setup) },
  // "all Blog and Social content permissions, no workspace permissions except view analytics"
  editor: {
    name: "Editor",
    permissions: [...Object.values(B), S.draft, S.schedule, S.approve, M.tasks, M.docs, W.analytics, W.ai],
  },
  // "view, write and save hidden posts, upload files, write social drafts"
  writer: { name: "Writer", permissions: [B.view, B.write, B.upload, S.draft, M.tasks, M.docs, W.ai] },
  // "all Social permissions, view blog, view analytics"
  social_manager: {
    name: "Social manager",
    permissions: [...Object.values(S), B.view, M.tasks, M.docs, W.analytics, W.ai],
  },
  // "view posts, files, calendar and analytics only"
  viewer: { name: "Viewer", permissions: [B.view, W.analytics] },
};

describe("permission set", () => {
  it("has exactly the permissions the spec names, grouped as Blog, Social, Work and Workspace", () => {
    expect([...PERMISSIONS].sort()).toEqual([...ALL].sort());
    expect(PERMISSION_GROUPS.map((g) => g.label)).toEqual(["Blog", "Social", "Work", "Workspace"]);
    expect(PERMISSION_INFO.map((p) => p.key).sort()).toEqual([...ALL].sort());
  });

  it("explains every permission in a plain sentence", () => {
    for (const p of PERMISSION_INFO) {
      expect(p.label.length).toBeGreaterThan(3);
      expect(p.description).toMatch(/^[A-Z].*\.$/);
      expect(p.description).not.toMatch(/\u2014/);
    }
  });
});

describe("built-in roles", () => {
  it("match the spec table exactly", () => {
    const actual = Object.fromEntries(
      BUILT_IN_ROLES.map((r) => [r.key, { name: r.name, permissions: [...r.permissions].sort() }]),
    );
    const expected = Object.fromEntries(
      Object.entries(specMatrix).map(([k, v]) => [
        k,
        { name: v.name, permissions: [...v.permissions].sort() },
      ]),
    );
    expect(actual).toEqual(expected);
  });

  it("give no role a permission outside the set", () => {
    const known = new Set<Permission>(PERMISSIONS);
    for (const role of BUILT_IN_ROLES) for (const p of role.permissions) expect(known.has(p)).toBe(true);
  });
});

describe("locked permissions", () => {
  it("lists Set up connections as Owner only and gives it to no other starting role", () => {
    expect([...LOCKED_PERMISSIONS]).toEqual(["workspace.setup"]);
    const holders = BUILT_IN_ROLES.filter((r) => r.permissions.includes("workspace.setup")).map((r) => r.key);
    expect(holders).toEqual(["owner"]);
  });
  it("explains the two new permissions in plain words", () => {
    const info = Object.fromEntries(PERMISSION_INFO.map((p) => [p.key, p]));
    expect(info["ai.use"]?.label).toBe("Use AI writing help");
    expect(info["workspace.setup"]?.label).toBe("Set up connections");
    expect(info["workspace.setup"]?.description).toMatch(/Owner/);
  });
});
