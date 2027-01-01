import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILT_IN_ROLES } from "@studio/core/rbac/permissions";
import { NAV_GROUPS, allNavItems, allPages, currentNavItem, visibleHrefs } from "./nav";

const appDir = join(import.meta.dirname, "../app/(studio)");

describe("navigation", () => {
  it("links only to pages that exist", () => {
    for (const item of allPages()) {
      const segments = item.href === "/" ? "" : item.href.slice(1);
      expect(existsSync(join(appDir, segments, "page.tsx")), `${item.href} has no page`).toBe(true);
    }
  });

  it("has unique destinations, labels and icons", () => {
    const items = allNavItems();
    for (const key of ["href", "label", "icon"] as const) {
      expect(new Set(items.map((i) => i[key])).size, key).toBe(items.length);
    }
  });

  it("lists inner pages under their own names, each below the page it is opened from", () => {
    expect(new Set(allPages().map((p) => p.href)).size).toBe(allPages().length);
    expect(new Set(allPages().map((p) => p.label)).size).toBe(allPages().length);
    expect(currentNavItem("/team/roles")?.label).toBe("Team");
    expect(currentNavItem("/developers/api/scripts")?.label).toBe("API");
    expect(currentNavItem("/plan/skills")?.label).toBe("Content plan");
    expect(currentNavItem("/plan/blog")?.label).toBe("Content plan");
  });

  it("marks Posts on its own page and on the page of one post", () => {
    expect(currentNavItem("/posts")?.label).toBe("Posts");
    expect(currentNavItem("/posts/0b9d7c0e-5a3f-4f0e-9a37-0d5a7a1f2c11")?.label).toBe("Posts");
  });

  it("starts with Home and groups the rest", () => {
    expect(NAV_GROUPS[0]?.label).toBeNull();
    expect(NAV_GROUPS[0]?.items[0]?.href).toBe("/");
    expect(NAV_GROUPS.slice(1).map((g) => g.label)).toEqual([
      "Work",
      "Planning",
      "Blog",
      "Social",
      "Workspace",
    ]);
  });

  it("keeps what holds blog and social posts out of both groups", () => {
    const pages = (label: string) => NAV_GROUPS.find((g) => g.label === label)!.items.map((i) => i.href);
    expect(pages("Planning")).toEqual(["/plan", "/calendar", "/files"]);
    expect(pages("Blog")).toEqual(["/posts", "/categories"]);
    expect(pages("Social")).toEqual(["/social-posts", "/compose", "/queue", "/accounts"]);
  });

  // Pages that are real now. Add a page here when its task replaces the "Not built yet" placeholder.
  const BUILT_PAGES = new Set([
    "/",
    "/tasks",
    "/docs",
    "/settings",
    "/team",
    "/activity",
    "/files",
    "/categories",
    "/calendar",
    "/posts",
    "/accounts",
    "/queue",
    "/plan",
    "/social-posts",
    "/compose",
    "/developers/api",
    "/developers/mcp",
  ]);

  it("says, for every page not built yet, which task builds it", () => {
    for (const item of allNavItems()) {
      if (BUILT_PAGES.has(item.href)) continue;
      expect(item.builtIn, item.href).toMatch(/^\d+\.\d+/);
    }
  });

  const navFor = (key: string) => visibleHrefs(BUILT_IN_ROLES.find((r) => r.key === key)!.permissions);

  it("shows a Writer tasks, docs, the plan, the calendar, files, both lists of posts, compose and queue, and of the workspace only their own tools and settings", () => {
    expect(navFor("writer")).toEqual([
      "/",
      "/tasks",
      "/docs",
      "/plan",
      "/calendar",
      "/files",
      "/posts",
      "/social-posts",
      "/compose",
      "/queue",
      "/developers/api",
      "/developers/mcp",
      "/settings",
      "/tasks/projects",
      "/plan/skills",
      "/plan/autopilot",
    ]);
  });

  it("shows the categories to an Editor, but not where whole websites are switched off", () => {
    expect(navFor("editor")).toContain("/categories");
    expect(navFor("editor")).not.toContain("/integrations");
  });

  it("shows a Viewer only what they can read", () => {
    expect(navFor("viewer")).toEqual([
      "/",
      "/calendar",
      "/files",
      "/posts",
      "/developers/api",
      "/developers/mcp",
      "/settings",
    ]);
  });

  it("shows the Owner every page, and an Admin every page but the backups", () => {
    const all = allPages().map((i) => i.href);
    expect(navFor("owner")).toEqual(all);
    expect(navFor("admin")).toEqual(all.filter((href) => href !== "/settings/backup"));
  });

  it("keeps Team and its Roles for the members who manage them", () => {
    for (const key of ["editor", "writer", "social_manager", "viewer"]) {
      expect(navFor(key)).not.toContain("/team/roles");
      expect(navFor(key)).not.toContain("/team");
    }
  });

  it("shows Team to someone who manages only roles, and only roles inside it", () => {
    expect(visibleHrefs(["workspace.roles"])).toEqual([
      "/",
      "/developers/api",
      "/developers/mcp",
      "/team",
      "/settings",
      "/team/roles",
    ]);
    expect(visibleHrefs(["workspace.members"])).toEqual([
      "/",
      "/developers/api",
      "/developers/mcp",
      "/team",
      "/settings",
    ]);
  });
});
