import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, repoConnection, settings } from "@studio/core/db/schema";
import { externalCommit } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { connectRepository } from "./connection";
import { APPS_STATUS_KEY, getAppsStatus, refreshApps } from "./discovery";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "./testing";

let fx: GithubFixture;
beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.deps.db.delete(repoConnection);
  await fx.deps.db.delete(apps);
  await fx.deps.db.delete(settings).where(eq(settings.key, APPS_STATUS_KEY));
  await connectRepository(fx.deps, TEST_ACTOR, {
    installationId: "1001",
    repository: MOCK_REPO,
    branch: "main",
  });
});

const list = async () => (await fx.deps.db.select().from(apps)).sort((a, b) => a.slug.localeCompare(b.slug));

const registryWith = (extra: string[]) => {
  const all = ["gridora", "odoosync", "fraudguard", "invizoai", ...extra];
  const imports = all.map((s) => `import { config as ${s} } from "./${s}/config";`).join("\n");
  return `${imports}\nexport const appConfigs: AppConfig[] = [${all.join(", ")}].map(validateAppConfig);\n`;
};

describe("apps come from the site", () => {
  it("lists the four seeded apps, switched off for blog and social", async () => {
    const r = await refreshApps(fx.deps, TEST_ACTOR);
    expect(r).toMatchObject({ ok: true, count: 4 });
    const rows = await list();
    expect(rows.map((a) => [a.slug, a.name])).toEqual([
      ["fraudguard", "FraudGuard"],
      ["gridora", "Gridora"],
      ["invizoai", "InvizoAI"],
      ["odoosync", "OdooSync"],
    ]);
    expect(rows.every((a) => !a.blogEnabled && !a.socialEnabled && a.inSite)).toBe(true);
  });

  it("adds a new app after refresh, switched off, and keeps the switches of the others", async () => {
    await refreshApps(fx.deps, TEST_ACTOR);
    await fx.deps.db.update(apps).set({ blogEnabled: true }).where(eq(apps.slug, "gridora"));
    await externalCommit({
      files: {
        "src/apps/registry.ts": registryWith(["newapp"]),
        "src/apps/newapp/config.ts": 'export const config = {\n  slug: "newapp",\n  name: "New App",\n};\n',
        "src/content/blog/newapp/.gitkeep": "",
      },
    });
    const r = await refreshApps(fx.deps, TEST_ACTOR);
    expect(r).toMatchObject({ ok: true, added: ["newapp"], removed: [], count: 5 });
    const rows = await list();
    const created = rows.find((a) => a.slug === "newapp")!;
    expect(created).toMatchObject({
      name: "New App",
      blogEnabled: false,
      socialEnabled: false,
      inSite: true,
    });
    expect(rows.find((a) => a.slug === "gridora")!.blogEnabled).toBe(true);
    const log = await fx.deps.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "github.apps_refreshed"));
    expect(log.some((l) => JSON.stringify(l.details).includes("newapp"))).toBe(true);
  });

  it("finds an app that only has a blog folder and falls back to its slug for the name", async () => {
    await externalCommit({ files: { "src/content/blog/folderonly/.gitkeep": "" } });
    await refreshApps(fx.deps, TEST_ACTOR);
    expect((await list()).find((a) => a.slug === "folderonly")).toMatchObject({ name: "folderonly" });
  });

  it("marks an app that left the site and keeps its row", async () => {
    await refreshApps(fx.deps, TEST_ACTOR);
    await externalCommit({
      files: {
        "src/apps/registry.ts": registryWith([])
          .replace(/, invizoai/, "")
          .replace(/import.*invizoai.*\n/, ""),
        "src/content/blog/invizoai/.gitkeep": null,
      },
    });
    const r = await refreshApps(fx.deps, TEST_ACTOR);
    expect(r).toMatchObject({ ok: true });
    const gone = (await list()).find((a) => a.slug === "invizoai")!;
    expect(gone.inSite).toBe(false);
  });

  it("keeps the last known list and shows the error when the registry cannot be parsed", async () => {
    await refreshApps(fx.deps, TEST_ACTOR);
    await externalCommit({ files: { "src/apps/registry.ts": "export const appConfigs = load().map(v);\n" } });
    const r = await refreshApps(fx.deps, TEST_ACTOR);
    expect(r).toMatchObject({ ok: false, code: "registry_unreadable" });
    expect((await list()).filter((a) => a.inSite)).toHaveLength(4);
    const status = await getAppsStatus(fx.deps.db);
    expect(status!.error).toMatch(/registry/i);
    expect(status!.count).toBe(4);
  });

  it("keeps the last known list when the registry file is missing, and recovers on the next good refresh", async () => {
    await refreshApps(fx.deps, TEST_ACTOR);
    await externalCommit({ files: { "src/apps/registry.ts": null } });
    expect(await refreshApps(fx.deps, TEST_ACTOR)).toMatchObject({ ok: false, code: "registry_unreadable" });
    expect((await list()).filter((a) => a.inSite)).toHaveLength(4);
    await externalCommit({ files: { "src/apps/registry.ts": registryWith([]) } });
    expect(await refreshApps(fx.deps, TEST_ACTOR)).toMatchObject({ ok: true });
    expect((await getAppsStatus(fx.deps.db))!.error).toBeNull();
  });
});
