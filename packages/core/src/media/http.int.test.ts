import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apps } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { testStorageConfig } from "../testing/env";
import {
  handleBlogCopy,
  handleDelete,
  handleDescribe,
  handleDetail,
  handleFile,
  handleList,
  handleUpload,
} from "./http";
import type { MediaDeps } from "./service";
import { createStorage } from "./storage";
import { jpegWithGps } from "./testing";

let fx: AuthFixture;
let deps: MediaDeps;
const actor = { memberId: null, email: "owner@example.com", name: "Owner" };
const session = (appScope: string[] | null): GuardSession => ({
  member: { id: "m", email: "a@example.com", name: "A", appScope },
  role: { id: "r", key: null, name: "R", permissions: [] },
});
const upload = (app: string | null, name: string, bytes: Buffer) =>
  new Request("http://localhost/api/media", {
    method: "POST",
    headers: { ...(app === null ? {} : { "x-app": app }), "x-file-name": encodeURIComponent(name) },
    body: new Uint8Array(bytes),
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

describe("media routes", () => {
  it("uploads, lists, describes, links and deletes; a scoped member of another app gets 404 on every id route", async () => {
    const res = await handleUpload(
      deps,
      session(null),
      actor,
      upload("gridora", "Team photo.jpg", await jpegWithGps(100, 50)),
    );
    expect(res.status).toBe(201);
    const { media } = (await res.json()) as {
      media: { id: string; fileName: string; thumbUrl: string; width: number };
    };
    expect(media).toMatchObject({ fileName: "Team photo.jpg", width: 100 });

    const list = (await (
      await handleList(deps, session(["gridora"]), new Request("http://localhost/api/media?app=gridora"))
    ).json()) as { total: number };
    expect(list.total).toBe(1);

    const described = await handleDescribe(deps, session(null), actor, media.id, {
      description: "The team on launch day",
    });
    expect(((await described.json()) as { media: { description: string } }).media.description).toBe(
      "The team on launch day",
    );

    const detail = (await (await handleDetail(deps, session(null), media.id)).json()) as {
      deletable: boolean;
      usage: unknown[];
    };
    expect(detail).toMatchObject({ deletable: true, usage: [] });

    const link = await handleFile(
      deps,
      session(null),
      media.id,
      new Request("http://localhost/api/media/x/file?size=thumb"),
    );
    expect(link.status).toBe(302);
    expect((await fetch(link.headers.get("location")!)).status).toBe(200);

    const outsider = session(["other"]);
    expect((await handleDetail(deps, outsider, media.id)).status).toBe(404);
    expect((await handleFile(deps, outsider, media.id, new Request("http://localhost/x"))).status).toBe(404);
    expect((await handleDescribe(deps, outsider, actor, media.id, { description: "x" })).status).toBe(404);
    expect((await handleDelete(deps, outsider, actor, media.id)).status).toBe(404);
    expect((await handleList(deps, outsider, new Request("http://localhost/api/media"))).status).toBe(200);
    expect(
      (
        (await (await handleList(deps, outsider, new Request("http://localhost/api/media"))).json()) as {
          total: number;
        }
      ).total,
    ).toBe(0);

    expect((await handleDelete(deps, session(null), actor, media.id)).status).toBe(200);
    expect((await handleDetail(deps, session(null), media.id)).status).toBe(404);
  });

  it("takes an upload without an app as a shared file that a scoped member sees too", async () => {
    const scoped = session(["gridora"]);
    const res = await handleUpload(deps, scoped, actor, upload(null, "shared.jpg", await jpegWithGps()));
    expect(res.status).toBe(201);
    const { media } = (await res.json()) as { media: { id: string; app: string | null } };
    expect(media.app).toBeNull();
    for (const viewer of [scoped, session(["other"]), session(null)])
      expect((await handleDetail(deps, viewer, media.id)).status).toBe(200);
    expect((await handleDetail(deps, session([]), media.id)).status).toBe(404);
    expect(
      (await handleUpload(deps, session([]), actor, upload(null, "b.jpg", await jpegWithGps()))).status,
    ).toBe(404);
  });

  it("lets a scoped member fill in a missing description of a shared file, but not change or delete it", async () => {
    const res = await handleUpload(deps, session(null), actor, upload(null, "logo.jpg", await jpegWithGps()));
    const { media } = (await res.json()) as { media: { id: string } };
    const scoped = session(["gridora"]);
    const describeAs = (who: GuardSession, description: string) =>
      handleDescribe(deps, who, actor, media.id, { description });
    expect((await describeAs(scoped, "The logo on a wall")).status).toBe(200);
    expect((await describeAs(scoped, "Something else")).status).toBe(403);
    expect((await handleDelete(deps, scoped, actor, media.id)).status).toBe(403);
    expect(await (await handleDetail(deps, scoped, media.id)).json()).toMatchObject({ changeable: false });
    expect(await (await handleDetail(deps, session(null), media.id)).json()).toMatchObject({
      changeable: true,
      media: { description: "The logo on a wall" },
    });
    expect((await handleDelete(deps, session(null), actor, media.id)).status).toBe(200);
  });

  it("answers 415 for a renamed non-image and 400 for an app name that cannot be one", async () => {
    const bad = await handleUpload(
      deps,
      session(null),
      actor,
      upload("gridora", "photo.jpg", Buffer.from("MZ not an image")),
    );
    expect(bad.status).toBe(415);
    expect(await bad.json()).toMatchObject({ message: "This file is not a supported image or video" });
    expect(
      (await handleUpload(deps, session(null), actor, upload("Not an app", "a.jpg", await jpegWithGps())))
        .status,
    ).toBe(400);
  });

  it("refuses a body that declares more than the video limit before reading it", async () => {
    const req = new Request("http://localhost/api/media", {
      method: "POST",
      headers: { "x-app": "gridora", "content-length": String(300 * 1024 * 1024) },
      body: "x",
    });
    expect((await handleUpload(deps, session(null), actor, req)).status).toBe(413);
  });
});

describe("blog copy route", () => {
  it("previews sizes, saves a copy under 1 MB at 1600 by 900 and keeps the original", async () => {
    const sharp = (await import("sharp")).default;
    const raw = Buffer.alloc(2400 * 1600 * 3);
    let seed = 9;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      raw[i] = seed >>> 24;
    }
    const big = await sharp(raw, { raw: { width: 2400, height: 1600, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer();
    expect(big.length).toBeGreaterThan(3_000_000);
    const up = await handleUpload(deps, session(null), actor, upload("gridora", "cover.jpg", big));
    const { media } = (await up.json()) as { media: { id: string } };
    const asker = session(null);

    expect((await handleBlogCopy(deps, asker, actor, media.id, { crop: "nope" })).status).toBe(400);
    const preview = await handleBlogCopy(deps, asker, actor, media.id, {
      crop: "cover",
      position: "top",
      preview: true,
    });
    const p = (await preview.json()) as {
      before: { sizeBytes: number };
      after: { sizeBytes: number; width: number; height: number };
      media: null;
    };
    expect(preview.status).toBe(200);
    expect(p.before.sizeBytes).toBeGreaterThan(3_000_000);
    expect(p.after).toMatchObject({ width: 1600, height: 900 });
    expect(p.after.sizeBytes).toBeLessThanOrEqual(1024 * 1024);
    expect(p.media).toBeNull();

    const saved = await handleBlogCopy(deps, asker, actor, media.id, { crop: "cover", position: "top" });
    expect(saved.status).toBe(201);
    const s = (await saved.json()) as {
      media: { id: string; sizeBytes: number; sourceMediaId: string; width: number };
    };
    expect(s.media).toMatchObject({ sourceMediaId: media.id, width: 1600 });
    expect(s.media.sizeBytes).toBeLessThanOrEqual(1024 * 1024);
    // the copy cannot be shrunk again, the original is untouched
    expect((await handleBlogCopy(deps, asker, actor, s.media.id, { crop: "cover" })).status).toBe(400);
    expect(
      ((await (await handleDetail(deps, asker, media.id)).json()) as { media: { sizeBytes: number } }).media
        .sizeBytes,
    ).toBe(p.before.sizeBytes);
    expect((await handleBlogCopy(deps, session(["other"]), actor, media.id, { crop: "fit" })).status).toBe(
      404,
    );
  });
});
