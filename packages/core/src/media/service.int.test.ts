import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  apps,
  posts,
  socialAccountApps,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { testStorageConfig } from "../testing/env";
import { MAX_IMAGE_BYTES } from "./limits";
import { blogFileName } from "./names";
import {
  deleteMedia,
  changeRefusal,
  getMedia,
  listMedia,
  mediaApps,
  mediaUsage,
  usageFor,
  uploadMedia,
  thumbKey,
  viewLink,
  type MediaDeps,
} from "./service";
import { createStorage } from "./storage";
import { jpegWithGps, tinyMp4 } from "./testing";

let fx: AuthFixture;
let deps: MediaDeps;
const actor = { memberId: null, email: "owner@example.com", name: "Owner" };
const session = (appScope: string[] | null): GuardSession => ({
  member: { id: "m", email: "a@example.com", name: "A", appScope },
  role: { id: "r", key: null, name: "R", permissions: [] },
});

beforeAll(async () => {
  fx = await createAuthFixture();
  deps = { db: fx.db, store: createStorage(testStorageConfig()) };
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora" },
    { slug: "other", name: "Other" },
  ]);
});
afterAll(async () => fx.close());

describe("uploadMedia", () => {
  it("rejects a file named photo.jpg that is not an image and stores nothing", async () => {
    const res = await uploadMedia(deps, actor, {
      app: "gridora",
      fileName: "photo.jpg",
      bytes: Buffer.from("MZ\u0090\u0000not an image at all"),
    });
    expect(res).toMatchObject({
      ok: false,
      status: 415,
      message: "This file is not a supported image or video",
    });
    expect((await listMedia(fx.db, session(null))).total).toBe(0);
  });

  it("stores a phone photo without its GPS data, in the database and in storage", async () => {
    const res = await uploadMedia(deps, actor, {
      app: "gridora",
      fileName: "../trip/IMG_0001.JPG",
      bytes: await jpegWithGps(80, 60),
    });
    if (!res.ok) throw new Error(res.message);
    expect(res.media).toMatchObject({
      fileName: "IMG_0001.JPG",
      mimeType: "image/jpeg",
      width: 80,
      height: 60,
      appSlug: "gridora",
    });
    const stored = await deps.store.get(res.media.storageKey);
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    expect(stored.includes(Buffer.from("GPS"))).toBe(false);
    expect(res.media.sizeBytes).toBe(stored.length);
    const [entry] = await fx.db.select().from(activityLog).where(eq(activityLog.action, "media.uploaded"));
    const thumb = await deps.store.get(thumbKey(res.media.storageKey));
    expect((await sharp(thumb).metadata()).width).toBe(80);
    expect(entry?.appSlug).toBe("gridora");
  });

  it("applies the limits per kind and reads video length", async () => {
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(MAX_IMAGE_BYTES + 1)]);
    const big = await uploadMedia(deps, actor, { app: "gridora", fileName: "big.jpg", bytes: huge });
    expect(big).toMatchObject({ ok: false });
    const video = await uploadMedia(deps, actor, {
      app: null,
      fileName: "clip.mp4",
      bytes: tinyMp4({ seconds: 95, width: 1280, height: 720, gps: true }),
    });
    if (!video.ok) throw new Error(video.message);
    expect(video.media).toMatchObject({
      mimeType: "video/mp4",
      durationSeconds: 95,
      width: 1280,
      appSlug: null,
    });
    expect((await deps.store.get(video.media.storageKey)).includes(Buffer.from("+51.5007"))).toBe(false);
  });

  it("refuses an app that does not exist", async () => {
    const res = await uploadMedia(deps, actor, {
      app: "nope",
      fileName: "a.jpg",
      bytes: await jpegWithGps(),
    });
    expect(res).toMatchObject({ ok: false, status: 404 });
  });
});

describe("browsing and scope", () => {
  it("shows a scoped member the files of their apps and the shared ones, never those of other apps", async () => {
    const mine = await uploadMedia(deps, actor, {
      app: "other",
      fileName: "other-photo.jpg",
      bytes: await jpegWithGps(),
    });
    if (!mine.ok) throw new Error("upload");
    const scoped = await listMedia(fx.db, session(["other"]));
    expect(scoped.items.map((m) => m.appSlug)).toEqual(["other", null]);
    expect(scoped.total).toBe(2);
    expect(await getMedia(fx.db, session(["other"]), mine.media.id)).not.toBeNull();
    const gridora = (await listMedia(fx.db, session(null), { app: "gridora" })).items[0]!;
    expect(await getMedia(fx.db, session(["other"]), gridora.id)).toBeNull();
    expect((await listMedia(fx.db, session([]))).total).toBe(0);
    const all = await listMedia(fx.db, session(null));
    expect(all.items.some((m) => m.appSlug === null)).toBe(true);
    expect(
      (await listMedia(fx.db, session(null), { type: "video" })).items.every(
        (m) => m.mimeType === "video/mp4",
      ),
    ).toBe(true);
    expect((await listMedia(fx.db, session(null), { search: "IMG_00" })).items).toHaveLength(1);
  });

  it("offers a post the files of its app and the shared ones", async () => {
    const offered = await listMedia(fx.db, session(null), { app: "other", withShared: true });
    expect(offered.items.map((m) => m.appSlug)).toEqual(["other", null]);
    expect((await listMedia(fx.db, session(null), { app: "other" })).items.map((m) => m.appSlug)).toEqual([
      "other",
    ]);
  });

  it("names the apps that still have files of their own, inside the member's apps", async () => {
    expect(await mediaApps(fx.db, session(null))).toEqual(["gridora", "other"]);
    expect(await mediaApps(fx.db, session(["other"]))).toEqual(["other"]);
    expect(await mediaApps(fx.db, session([]))).toEqual([]);
  });
});

describe("shared files", () => {
  const shared = async (fileName: string) => {
    const up = await uploadMedia(deps, actor, { app: null, fileName, bytes: await jpegWithGps() });
    if (!up.ok) throw new Error(up.message);
    return up.media;
  };
  const post = async (appSlug: string, slug: string, title: string, cover: string) =>
    (
      await fx.db
        .insert(posts)
        .values({ appSlug, slug, title, date: "2027-01-01", cover, status: "visible" })
        .returning()
    )[0]!;

  it("are found in the posts of every app, and a scoped member reads only the names in their apps", async () => {
    const file = await shared("team.jpg");
    const one = await post("gridora", "one", "Gridora news", `/blog/gridora/${blogFileName(file)}`);
    const two = await post("other", "two", "Other news", `/blog/other/${blogFileName(file)}`);
    const usage = await mediaUsage(fx.db, file);
    expect(usage.items.map((i) => i.id).sort()).toEqual([one.id, two.id].sort());

    expect(await usageFor(fx.db, session(null), usage)).toMatchObject({ elsewhere: 0 });
    const mine = await usageFor(fx.db, session(["other"]), usage);
    expect(mine.items.map((i) => i.label)).toEqual(["Other news"]);
    expect(mine.blocking.map((i) => i.label)).toEqual(["Other news"]);
    expect(mine.elsewhere).toBe(1);

    // As the member who added it: anyone else in "other" is refused before usage is looked at.
    const refused = await deleteMedia(deps, session(["other"]), actor, { ...file, uploadedBy: "m" });
    expect(refused).toMatchObject({ ok: false, status: 409 });
    expect(!refused.ok && refused.message).toContain('"Other news"');
    expect(!refused.ok && refused.message).not.toContain("Gridora news");
    expect(!refused.ok && refused.message).toContain("outside your apps");
    await fx.db.delete(posts);
  });

  it("show a scoped member only the social posts they may open", async () => {
    const file = await shared("social.jpg");
    const add = async (mainText: string, app: string | null) => {
      const [sp] = await fx.db
        .insert(socialPosts)
        .values({ mainText, mediaIds: [file.id] })
        .returning();
      if (!app) return;
      const [account] = await fx.db
        .insert(socialAccounts)
        .values({
          network: "x",
          targetKind: "profile",
          externalId: mainText,
          name: mainText,
          status: "connected",
        })
        .returning();
      await fx.db.insert(socialAccountApps).values({ accountId: account!.id, appSlug: app });
      await fx.db.insert(socialDeliveries).values({ socialPostId: sp!.id, accountId: account!.id });
    };
    await add("For Gridora", "gridora");
    await add("For Other", "other");
    await add("Somebody's draft", null);
    const usage = await mediaUsage(fx.db, file);
    expect(usage.items).toHaveLength(3);
    const mine = await usageFor(fx.db, session(["other"]), usage);
    expect(mine.items.map((i) => i.label)).toEqual(["For Other"]);
    expect(mine.elsewhere).toBe(2);
    await fx.db.delete(socialPosts);
  });

  it("are changed by the person who added them or by a member who reaches every app", async () => {
    const file = { ...(await shared("mine.jpg")), uploadedBy: "m" };
    const others = { ...file, uploadedBy: "someone-else" };
    expect(changeRefusal(session(["other"]), file)).toBeNull();
    expect(changeRefusal(session(null), others)).toBeNull();
    expect(changeRefusal(session(["other"]), others)).toMatchObject({ ok: false, status: 403 });
    expect(changeRefusal(session(["other"]), { ...others, appSlug: "other" })).toBeNull();
  });
});

describe("links", () => {
  it("makes a link that opens the file and lasts 15 minutes", async () => {
    const row = (await listMedia(fx.db, session(null), { app: "gridora" })).items[0]!;
    const url = await viewLink(deps, row);
    expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe("900");
    expect((await fetch(url)).status).toBe(200);
  });
});

describe("deleting", () => {
  it("refuses to delete the cover of a visible post and names the post, then allows it once the post is hidden", async () => {
    const up = await uploadMedia(deps, actor, {
      app: "gridora",
      fileName: "cover.png",
      bytes: await sharp({ create: { width: 20, height: 10, channels: 3, background: "#369" } })
        .png()
        .toBuffer(),
    });
    if (!up.ok) throw new Error("upload");
    const file = blogFileName(up.media);
    const [post] = await fx.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "launch",
        title: "Launch day",
        date: "2027-01-01",
        cover: `/blog/gridora/${file}`,
        status: "visible",
      })
      .returning();
    const usage = await mediaUsage(fx.db, up.media);
    expect(usage.items).toMatchObject([{ kind: "post", label: "Launch day", href: `/posts/${post!.id}` }]);
    const refused = await deleteMedia(deps, session(null), actor, up.media);
    expect(refused).toMatchObject({ ok: false, status: 409 });
    expect(!refused.ok && refused.message).toContain('"Launch day"');
    expect(await getMedia(fx.db, session(null), up.media.id)).not.toBeNull();

    await fx.db.update(posts).set({ status: "hidden" }).where(eq(posts.id, post!.id));
    expect(await deleteMedia(deps, session(null), actor, up.media)).toEqual({ ok: true });
    expect(await getMedia(fx.db, session(null), up.media.id)).toBeNull();
    await expect(deps.store.get(up.media.storageKey)).rejects.toThrow();
  });

  it("refuses to delete a file in a queued social post but not in a draft", async () => {
    const up = await uploadMedia(deps, actor, {
      app: "gridora",
      fileName: "s.jpg",
      bytes: await jpegWithGps(),
    });
    if (!up.ok) throw new Error("upload");
    const [sp] = await fx.db
      .insert(socialPosts)
      .values({ mainText: "Launch news", mediaIds: [up.media.id], status: "queued" })
      .returning();
    const refused = await deleteMedia(deps, session(null), actor, up.media);
    expect(refused).toMatchObject({ ok: false, status: 409 });
    expect(!refused.ok && refused.message).toContain("Launch news");
    await fx.db.update(socialPosts).set({ status: "draft" }).where(eq(socialPosts.id, sp!.id));
    expect(await deleteMedia(deps, session(null), actor, up.media)).toEqual({ ok: true });
  });
});
