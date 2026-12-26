import { listMedia } from "@studio/core/media/service";
import { jpegWithGps, noisyImage, smallPng, tinyMp4 } from "@studio/core/media/testing";
import { apps, media, posts, socialPosts } from "@studio/core/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallResult } from "../run";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";
import { MAX_TOOL_IMAGE_BYTES } from "./files";

let fx: StudioFixture;
let owner = "";
let viewer = "";
let onlyStackly = "";

beforeAll(async () => {
  fx = await createStudioFixture();
  owner = (await fx.token()).token;
  viewer = (await fx.token({ role: "viewer" })).token;
  onlyStackly = (await fx.token({ role: "editor", memberApps: ["stackly"] })).token;
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(media);
  fx.store.files.clear();
});
afterEach(() => vi.restoreAllMocks());

const errorOf = (result: CallResult) => {
  if (result.ok) throw new Error("the call was not refused");
  return result.error;
};
const refused = (status: number, code: string) => ({ ok: false, status, error: { code } });
const image = (data: Buffer | string, more: object = {}) => ({
  app: "gridora",
  fileName: "warehouse.jpg",
  description: "Shelves in a warehouse",
  data: typeof data === "string" ? data : data.toString("base64"),
  ...more,
});

describe("upload_image", () => {
  it("cleans the photo like an upload in the browser and puts it in Files", async () => {
    const photo = await jpegWithGps(640, 480);
    expect(photo.includes("TestPhone")).toBe(true);
    const saved = await fx.ok(owner, "upload_image", image(photo), "key-upload-1");
    expect(saved).toMatchObject({
      app: "gridora",
      mimeType: "image/jpeg",
      width: 640,
      height: 480,
      blogAddress: expect.stringMatching(/^\/blog\/gridora\/warehouse-[0-9a-f]{8}\.jpg$/),
    });
    const [kept] = [...fx.store.files.values()];
    expect(kept!.includes("TestPhone")).toBe(false);
    expect((await fx.ok(owner, "list_files")).files).toMatchObject([
      { id: saved.id, description: "Shelves in a warehouse", kind: "image" },
    ]);
    expect(await fx.ok(owner, "upload_image", image(photo), "key-upload-1")).toEqual(saved);
    expect(await fx.auth.db.select().from(media)).toHaveLength(1);
  });

  it("refuses more than 4 MB with the limit and the other ways, and takes a file just below it", async () => {
    const big = await fx.call(owner, "upload_image", image(Buffer.alloc(6 * 1024 * 1024, 1)));
    expect(big).toMatchObject(refused(413, "too_large"));
    const { message } = errorOf(big);
    expect(message).toMatch(/4(\.0)? MB/);
    expect(message).toContain("Files page");
    expect(message).toContain("/api/v1/media");
    expect(
      await fx.call(owner, "upload_image", image(Buffer.alloc(MAX_TOOL_IMAGE_BYTES + 1, 1))),
    ).toMatchObject(refused(413, "too_large"));
    const large = await noisyImage(1100, 1100, "png");
    expect(large.length).toBeGreaterThan(3 * 1024 * 1024);
    expect(large.length).toBeLessThan(MAX_TOOL_IMAGE_BYTES);
    await fx.ok(owner, "upload_image", image(large, { fileName: "noise.png" }));
  });

  it("takes only images, by what they are and not by their name", async () => {
    const text = Buffer.from("just some words, not a picture at all");
    expect(await fx.call(owner, "upload_image", image(text))).toMatchObject({ ok: false, status: 415 });
    const video = await fx.call(owner, "upload_image", image(tinyMp4({ seconds: 3 })));
    expect(video).toMatchObject(refused(415, "unsupported_type"));
    expect(errorOf(video).message).toContain("/api/v1/media");
    expect(await fx.auth.db.select().from(media)).toHaveLength(0);
  });

  it("never fetches an address", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    for (const address of [
      "https://example.com/a.jpg",
      "http://127.0.0.1/a.jpg",
      "data:image/png;base64,AAAA",
    ])
      expect(await fx.call(owner, "upload_image", image(address))).toMatchObject({
        ...refused(400, "invalid_input"),
        error: { problems: [{ field: "data", message: expect.stringContaining("does not fetch") }] },
      });
    expect(
      await fx.call(owner, "upload_image", { ...image("AAAA"), url: "https://example.com" }),
    ).toMatchObject({
      error: { problems: [{ field: "url" }] },
    });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("needs a description and the right, and hides other apps", async () => {
    const png = await smallPng();
    expect(await fx.call(owner, "upload_image", image(png, { description: " " }))).toMatchObject({
      error: { problems: [{ field: "description" }] },
    });
    expect(await fx.call(viewer, "upload_image", image(png))).toMatchObject(refused(403, "forbidden"));
    for (const app of ["gridora", "no-such-app"])
      expect(await fx.call(onlyStackly, "upload_image", image(png, { app })), app).toMatchObject({
        ...refused(404, "not_found"),
        error: { message: "That app was not found." },
      });
    expect(await fx.ok(onlyStackly, "upload_image", image(png, { app: "stackly" }))).toMatchObject({
      app: "stackly",
    });
    for (const token of [owner, onlyStackly])
      expect(await fx.ok(token, "upload_image", image(png, { app: "company" }))).toMatchObject({
        app: null,
        blogAddress: expect.stringMatching(/^\/blog\/\{app\}\/warehouse-[0-9a-f]{8}\.png$/),
      });
  });
});

describe("the library", () => {
  it("lists what the service lists, page by page", async () => {
    const add = async (second: number, options: Parameters<typeof fx.addMedia>[0]) => {
      const { id } = await fx.addMedia(options);
      const createdAt = new Date(Date.UTC(2027, 0, 1, 0, 0, second));
      await fx.auth.db.update(media).set({ createdAt }).where(eq(media.id, id));
    };
    for (let i = 0; i < 5; i++) await add(i, { name: `photo-${i}.jpg`, appSlug: i === 4 ? null : "gridora" });
    await add(5, { name: "clip.mp4", mimeType: "video/mp4", appSlug: "stackly" });
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await fx.ok(owner, "list_files", { limit: 2, ...(cursor ? { cursor } : {}) });
      if (!cursor) await add(6, { name: "added-meanwhile.jpg" });
      seen.push(...page.files.map((f: { fileName: string }) => f.fileName));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual([
      "clip.mp4",
      "photo-4.jpg",
      "photo-3.jpg",
      "photo-2.jpg",
      "photo-1.jpg",
      "photo-0.jpg",
    ]);
    const { session } = await fx.callerOf(owner);
    const service = await listMedia(fx.auth.db, session, {});
    const all = (await fx.ok(owner, "list_files")).files;
    expect(all.map((f: { id: string }) => f.id).sort()).toEqual(service.items.map((r) => r.id).sort());
    const names = async (token: string, input: object) =>
      (await fx.ok(token, "list_files", input)).files.map((f: { fileName: string }) => f.fileName);
    expect(await names(owner, { app: "company" })).toEqual(["photo-4.jpg"]);
    expect(await names(owner, { kind: "video" })).toEqual(["clip.mp4"]);
    expect(await names(owner, { app: "gridora", search: "photo-1" })).toEqual(["photo-1.jpg"]);
    const mine = await listMedia(fx.auth.db, (await fx.callerOf(onlyStackly)).session, {});
    expect((await names(onlyStackly, {})).sort()).toEqual(mine.items.map((r) => r.fileName).sort());
    expect(await fx.call(onlyStackly, "list_files", { app: "gridora" })).toMatchObject(
      refused(404, "not_found"),
    );
  });

  it("reads, describes and deletes a file, and keeps one that the site uses", async () => {
    const { id, blogAddress } = await fx.ok(
      owner,
      "upload_image",
      image(await smallPng(), { fileName: "a.png" }),
    );
    const read = await fx.ok(owner, "get_file", { id });
    expect(read).toMatchObject({ blogAddress, blogProblems: [], usedIn: [], deletable: true });
    expect(read.link).toContain("sig=test");
    const input = { id, revision: read.revision, description: "Green shelves" };
    const changed = await fx.ok(owner, "describe_file", input);
    expect(changed.revision).not.toBe(read.revision);
    expect(await fx.call(owner, "describe_file", { ...input, description: "Older" })).toMatchObject(
      refused(409, "conflict"),
    );
    expect((await fx.ok(owner, "get_file", { id })).description).toBe("Green shelves");
    const [post] = await fx.auth.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "uses-it",
        title: "Uses it",
        date: "2027-01-10",
        cover: blogAddress,
        status: "visible",
      })
      .returning();
    expect(await fx.ok(owner, "get_file", { id })).toMatchObject({
      deletable: false,
      usedIn: [{ kind: "post", id: post!.id, title: "Uses it", status: "visible" }],
    });
    expect(await fx.call(owner, "delete_file", { id })).toMatchObject(refused(409, "in_use"));
    await fx.auth.db.delete(posts);
    expect(await fx.ok(owner, "delete_file", { id })).toEqual({ id, deleted: true });
    expect(await fx.call(owner, "get_file", { id })).toMatchObject(refused(404, "not_found"));
  });

  it("asks for the publish scope to describe a picture that an approved social post is about to send", async () => {
    const { id } = await fx.addMedia({ appSlug: "gridora" });
    const writer = (await fx.token({ scopes: ["read", "write"] })).token;
    const [post] = await fx.auth.db
      .insert(socialPosts)
      .values({ mainText: "Soon", mediaIds: [id], status: "waiting_approval" })
      .returning();
    const describe = async (token: string, description: string) => {
      const { revision } = await fx.ok(token, "get_file", { id });
      return fx.call(token, "describe_file", { id, revision, description });
    };
    expect(await describe(writer, "Before approval")).toMatchObject({ ok: true });
    for (const status of ["queued", "publishing", "missed", "failed", "partly_failed"] as const) {
      await fx.auth.db.update(socialPosts).set({ status }).where(eq(socialPosts.id, post!.id));
      expect(await describe(writer, `As ${status}`), status).toMatchObject(
        refused(403, "insufficient_scope"),
      );
      expect(await describe(owner, `Owner, ${status}`), status).toMatchObject({ ok: true });
    }
    await fx.auth.db.update(socialPosts).set({ status: "published" }).where(eq(socialPosts.id, post!.id));
    expect(await describe(writer, "Afterwards")).toMatchObject({ ok: true });
    await fx.auth.db.delete(socialPosts);
  });

  it("gives other apps' files the 404 of a file that is not there, and refuses a role without the right", async () => {
    const { id } = await fx.addMedia({ appSlug: "gridora" });
    for (const [name, more] of [
      ["get_file", {}],
      ["describe_file", { revision: "x", description: "Mine" }],
      ["delete_file", {}],
      ["make_blog_copy", { crop: "fit" }],
    ] as const) {
      const other = await fx.call(onlyStackly, name, { id, ...more });
      expect(other, name).toMatchObject(refused(404, "not_found"));
      expect(other).toEqual(
        await fx.call(onlyStackly, name, { id: "00000000-0000-4000-8000-000000000000", ...more }),
      );
      if (name !== "get_file")
        expect(await fx.call(viewer, name, { id, ...more }), name).toMatchObject(refused(403, "forbidden"));
    }
  });

  it("shares a file of no app: a limited tool reads it, but changes only what it added itself", async () => {
    const png = await smallPng();
    const theirs = await fx.ok(owner, "upload_image", image(png, { app: "company" }));
    const own = await fx.ok(onlyStackly, "upload_image", image(png, { app: "company" }));
    await fx.auth.db.insert(posts).values({
      appSlug: "gridora",
      slug: "secret",
      title: "Not for Stackly",
      date: "2027-01-10",
      cover: own.blogAddress.replace("{app}", "gridora"),
      status: "visible",
    });
    expect((await fx.ok(onlyStackly, "list_files")).files).toHaveLength(2);
    expect(await fx.ok(onlyStackly, "get_file", { id: own.id })).toMatchObject({
      usedIn: [],
      usedElsewhere: 1,
      deletable: false,
    });
    expect(await fx.ok(owner, "get_file", { id: own.id })).toMatchObject({
      usedIn: [{ title: "Not for Stackly" }],
      usedElsewhere: 0,
    });
    const refusal = await fx.call(onlyStackly, "delete_file", { id: own.id });
    expect(refusal).toMatchObject(refused(409, "in_use"));
    expect(errorOf(refusal).message).not.toContain("Not for Stackly");
    const change = { id: theirs.id, revision: theirs.revision, description: "Mine now" };
    expect(await fx.call(onlyStackly, "describe_file", change)).toMatchObject(refused(403, "not_yours"));
    expect(await fx.call(onlyStackly, "delete_file", { id: theirs.id })).toMatchObject(
      refused(403, "not_yours"),
    );
    await fx.auth.db.delete(posts);
    expect(await fx.ok(onlyStackly, "delete_file", { id: own.id })).toMatchObject({ deleted: true });
  });

  it("makes a smaller copy for the blog and keeps the original", async () => {
    const large = await noisyImage(1100, 1100, "png");
    const { id } = await fx.ok(owner, "upload_image", image(large, { fileName: "noise.png" }));
    expect((await fx.ok(owner, "get_file", { id })).blogProblems).toHaveLength(1);
    const copy = await fx.ok(owner, "make_blog_copy", { id, crop: "cover", position: "top" });
    expect(copy.copyOf).toBe(id);
    expect(copy.sizeBytes).toBeLessThanOrEqual(1024 * 1024);
    expect((await fx.ok(owner, "get_file", { id: copy.id })).blogProblems).toEqual([]);
    expect((await fx.ok(owner, "list_files")).files).toHaveLength(2);
  });
});
