import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  apps,
  appTerms,
  autopilotRules,
  ideas,
  media,
  posts,
  projects,
  socialAccountApps,
  socialAccounts,
  websiteKeys,
  writingSkills,
} from "../db/schema";
import { uploadMedia } from "../media/service";
import { createIdea, updateIdea } from "../plan/ideas";
import { createSkill } from "../plan/skills";
import type { GuardSession } from "../rbac/authorize";
import { storeStorage } from "../site/storage";
import { createWebsiteFixture, type WebsiteFixture } from "../website/testing";
import { createWebsiteKey, endWebsiteKey } from "../website/keys";
import { addApp, renameApp } from "./add";
import { lockApp } from "./lock";
import { appHoldings, removeApp } from "./remove";
import { setAppSwitch } from "./switches";

let fx: WebsiteFixture;
let session: GuardSession;
const actor = { memberId: null, email: "owner@example.com", name: "Olga Owner" };
beforeAll(async () => {
  fx = await createWebsiteFixture();
  session = {
    member: { id: fx.auth.ownerId, email: "owner@example.com", name: "Olga Owner", appScope: null },
    role: {
      id: "r",
      key: "owner",
      name: "Owner",
      permissions: ["blog.view", "blog.write", "social.compose"],
    },
  };
});
afterAll(() => fx.auth.close());
beforeEach(async () => {
  for (const table of [
    appTerms,
    posts,
    media,
    ideas,
    autopilotRules,
    writingSkills,
    socialAccountApps,
    websiteKeys,
    projects,
  ])
    await fx.auth.db.delete(table);
  await fx.auth.db
    .update(apps)
    .set({ removedAt: null, inSite: true, blogEnabled: true, socialEnabled: true });
  await storeStorage(fx.auth.db, "studio", null);
});

const now = () => fx.auth.clock.now;
const remove = (slug = "shop") => removeApp(fx.auth.db, actor, slug, now());
const app = async (slug = "shop") => (await fx.auth.db.select().from(apps).where(eq(apps.slug, slug)))[0]!;
const idea = (appSlug = "shop") => createIdea(fx.auth.db, session, { text: "An idea", appSlug });

describe("removing an app that holds nothing", () => {
  it("takes it out, keeps its row and names who did it", async () => {
    expect(await remove()).toEqual({ ok: true, name: "Shop" });
    expect(await app()).toMatchObject({
      removedAt: now(),
      inSite: false,
      blogEnabled: false,
      socialEnabled: false,
    });
    const [entry] = await fx.auth.db.select().from(activityLog).where(eq(activityLog.action, "app.removed"));
    expect(entry).toMatchObject({ actorName: "Olga Owner", targetLabel: "Shop", appSlug: "shop" });
    expect((await app("notes")).removedAt).toBeNull();
    expect(await remove()).toMatchObject({ ok: false, status: 404 });
    expect(await remove("never-there")).toMatchObject({ ok: false, status: 404 });
    expect(await setAppSwitch(fx.auth.db, actor, "shop", { blog: true })).toMatchObject({ status: 404 });
  });

  it("ends its Autopilot and leaves the one of other apps", async () => {
    await fx.auth.db.insert(autopilotRules).values(
      ["shop", "notes"].map((appSlug) => ({
        appSlug,
        enabled: true,
        memberId: fx.auth.ownerId,
        accountIds: [],
        provider: "openai" as const,
      })),
    );
    expect(await remove()).toMatchObject({ ok: true });
    expect((await fx.auth.db.select().from(autopilotRules)).map((r) => r.appSlug)).toEqual(["notes"]);
  });

  it("takes its categories and tags away and leaves those of other apps", async () => {
    await fx.auth.db
      .insert(appTerms)
      .values(["shop", "notes"].map((appSlug) => ({ appSlug, kind: "tag" as const, name: "News" })));
    expect(await remove()).toMatchObject({ ok: true });
    expect((await fx.auth.db.select().from(appTerms)).map((r) => r.appSlug)).toEqual(["notes"]);
  });

  it("does not count what is deleted, ended, past its day or of another app", async () => {
    await fx.addPost({ slug: "gone", deletedAt: now() });
    await fx.addPicture({ deletedAt: now() });
    await fx.addPost({ slug: "other", appSlug: "notes" });
    const ended = await fx.makeKey();
    await endWebsiteKey(fx.auth.deps, fx.owner, ended.id);
    const old = await fx.makeKey();
    await fx.auth.db.update(websiteKeys).set({ expiresAt: now() }).where(eq(websiteKeys.id, old.id));
    expect(await remove()).toMatchObject({ ok: true });
  });

  it("clears away an empty post somebody once opened, but not one that may still be open", async () => {
    const empty = { title: "", status: "hidden" as const };
    const minutesAgo = (n: number) => new Date(now().getTime() - n * 60_000);
    const open = await fx.addPost({ slug: "post", ...empty, createdAt: minutesAgo(5) });
    expect(await remove()).toMatchObject({ status: 409, holds: [{ kind: "opened", count: 1 }] });
    await fx.changePost(open, { createdAt: minutesAgo(61) });
    expect(await remove()).toMatchObject({ ok: true });
    const [row] = await fx.auth.db.select().from(posts).where(eq(posts.id, open));
    expect(row!.deletedAt).toEqual(now());
  });
});

describe("an app that holds something", () => {
  it("stays, and the answer names each kind with its number", async () => {
    await fx.addPost({ slug: "a" });
    await fx.addPost({ slug: "b", status: "hidden" });
    await fx.addPicture();
    await idea();
    await createSkill(fx.auth.db, session, { name: "S", instructions: "I", kind: "both", appSlug: "shop" });
    const [account] = await fx.auth.db
      .insert(socialAccounts)
      .values({ network: "bluesky", externalId: "x", name: "A", targetKind: "profile" })
      .returning({ id: socialAccounts.id });
    await fx.auth.db.insert(socialAccountApps).values({ accountId: account!.id, appSlug: "shop" });
    await fx.makeKey();
    const holds = [
      { kind: "posts", count: 2 },
      { kind: "files", count: 1 },
      { kind: "ideas", count: 1 },
      { kind: "skills", count: 1 },
      { kind: "accounts", count: 1 },
      { kind: "keys", count: 1 },
    ];
    expect(await remove()).toMatchObject({ ok: false, status: 409, code: "app_in_use", holds });
    expect((await app()).removedAt).toBeNull();
    expect(await appHoldings(fx.auth.db, ["shop", "notes"], now())).toEqual(new Map([["shop", holds]]));
  });

  it.each([
    ["posts", () => fx.addPost({ slug: "a" })],
    ["files", () => fx.addPicture()],
    ["ideas", () => idea()],
    [
      "skills",
      () => createSkill(fx.auth.db, session, { name: "S", instructions: "I", kind: "both", appSlug: "shop" }),
    ],
    ["keys", () => fx.makeKey()],
    ["projects", () => fx.auth.db.insert(projects).values({ name: "Shop", appSlug: "shop" })],
  ])("is kept by %s alone", async (kind, add) => {
    await add();
    expect(await remove()).toMatchObject({ status: 409, holds: [{ kind, count: 1 }] });
  });
});

describe("at the same moment", () => {
  const waiting = () =>
    vi.waitFor(async () => {
      const [row] = await fx.auth.temp.sql`
        select count(*)::int as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`;
      expect(row!.n).toBe(1);
    });

  it("a post that is being created stops the removal", async () => {
    let removing: ReturnType<typeof remove>;
    await fx.auth.db.transaction(async (tx) => {
      expect(await lockApp(tx, "shop")).toBe(true);
      await tx.insert(posts).values({ appSlug: "shop", slug: "new", title: "New", date: "2027-01-01" });
      removing = remove();
      await waiting();
    });
    expect(await removing!).toMatchObject({ status: 409, holds: [{ kind: "posts", count: 1 }] });
  });

  it("whatever comes after the removal finds no app", async () => {
    const [existing] = [await createIdea(fx.auth.db, session, { text: "Without an app" })];
    let creating: ReturnType<typeof idea>;
    await fx.auth.db.transaction(async (tx) => {
      await tx.select().from(apps).where(eq(apps.slug, "shop")).for("update");
      creating = idea();
      await waiting();
      await tx.update(apps).set({ removedAt: now(), inSite: false }).where(eq(apps.slug, "shop"));
    });
    expect(await creating!).toMatchObject({ ok: false, code: "app_not_found" });
    const put = vi.fn(async () => {});
    const answers = [
      await updateIdea(fx.auth.db, session, (existing as { id: string }).id, { appSlug: "shop" }),
      await createSkill(fx.auth.db, session, { name: "S", instructions: "I", kind: "both", appSlug: "shop" }),
      await uploadMedia(
        { db: fx.auth.db, store: { put } as never },
        { memberId: fx.auth.ownerId, email: null, name: null } as never,
        {
          app: "shop",
          fileName: "a.png",
          bytes: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            "base64",
          ),
        },
      ),
      await createWebsiteKey(fx.auth.deps, fx.owner, { name: "A", app: "shop", perMinute: 60, days: 90 }),
    ];
    expect(answers.map((a) => a.ok)).toEqual([false, false, false, false]);
    expect(put).not.toHaveBeenCalled();
  });
});

describe("with posts on GitHub", () => {
  it("keeps an app the repository lists and lets go of one it no longer lists", async () => {
    await storeStorage(fx.auth.db, "github", null);
    expect(await remove()).toMatchObject({ ok: false, status: 409, code: "app_from_site" });
    await fx.auth.db.update(apps).set({ inSite: false }).where(eq(apps.slug, "shop"));
    expect(await remove()).toMatchObject({ ok: true });
  });
});

describe("bringing it back", () => {
  it("adding an app with the same name does it, with its blog on", async () => {
    await remove();
    expect(await addApp(fx.auth.db, actor, "Shop")).toMatchObject({ ok: true, slug: "shop" });
    expect(await app()).toMatchObject({ removedAt: null, inSite: true, blogEnabled: true });
    expect(await addApp(fx.auth.db, actor, "Shop")).toMatchObject({ ok: false, status: 409 });
  });
});

describe("the name of an app", () => {
  it("is taken from a pasted web address", async () => {
    expect(await addApp(fx.auth.db, actor, "https://example.com/tools/stock-sync/")).toMatchObject({
      ok: true,
      slug: "stock-sync",
      name: "Stock sync",
    });
    expect(await addApp(fx.auth.db, actor, "https://www.example.com")).toMatchObject({ name: "example.com" });
  });

  it("can be changed without changing the short name, and is not used twice", async () => {
    expect(await renameApp(fx.auth.db, actor, "stock-sync", " StockSync ")).toEqual({
      ok: true,
      slug: "stock-sync",
      name: "StockSync",
    });
    expect(await renameApp(fx.auth.db, actor, "example-com", "stocksync")).toMatchObject({ status: 409 });
    expect(await addApp(fx.auth.db, actor, "stocksync")).toMatchObject({ ok: false, status: 409 });
    expect(await renameApp(fx.auth.db, actor, "example-com", " ")).toMatchObject({ status: 422 });
    expect(await renameApp(fx.auth.db, actor, "nothing", "Other")).toMatchObject({ status: 404 });
    const [entry] = await fx.auth.db.select().from(activityLog).where(eq(activityLog.action, "app.renamed"));
    expect(entry).toMatchObject({ appSlug: "stock-sync", targetLabel: "StockSync" });
  });
});
