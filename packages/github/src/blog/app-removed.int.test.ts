import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addApp } from "@studio/core/apps/add";
import { removeApp } from "@studio/core/apps/remove";
import { apps, posts } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { createWebsiteFixture, type WebsiteFixture } from "@studio/core/website/testing";
import { actorOf, createPost, startPost } from "./create";
import { restoreDeleted } from "./history";
import type { PostDeps } from "./save";

let fx: WebsiteFixture;
let deps: PostDeps;
let session: GuardSession;
beforeAll(async () => {
  fx = await createWebsiteFixture();
  deps = { db: fx.auth.db, timeZone: "Europe/Berlin", now: () => fx.auth.clock.now } as PostDeps;
  session = {
    member: { id: fx.auth.ownerId, email: "owner@example.com", name: "Olga", appScope: null },
    role: { id: "r", key: "owner", name: "Owner", permissions: ["blog.view", "blog.write", "blog.delete"] },
  };
  await fx.auth.db.update(apps).set({ blogEnabled: true });
});
afterAll(() => fx.auth.close());

describe("posts of a removed app", () => {
  it("cannot be created or restored until the app is added again", async () => {
    const who = actorOf(session);
    const id = await fx.addPost({ slug: "old", status: "hidden", deletedAt: fx.auth.clock.now });
    expect(await removeApp(fx.auth.db, who, "shop", fx.auth.clock.now)).toMatchObject({ ok: true });
    expect(await createPost(deps, session, who, { app: "shop", title: "New" })).toMatchObject({
      status: 404,
    });
    expect(await startPost(deps, session, who, { app: "shop" })).toMatchObject({ status: 404 });
    const refused = await restoreDeleted(deps, session, who, id);
    expect(refused).toMatchObject({ ok: false, status: 409, code: "app_removed" });
    expect((refused as { message: string }).message).toContain("Add the app again");

    expect(await addApp(fx.auth.db, who, "Shop")).toMatchObject({ ok: true });
    expect(await restoreDeleted(deps, session, who, id)).toMatchObject({ ok: true });
    const [row] = await fx.auth.db.select().from(posts).where(eq(posts.id, id));
    expect(row!.deletedAt).toBeNull();
  });
});
