import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, posts, roles, socialAccounts, socialPosts } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { saveSocialPost } from "../publishing/posts";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { AnalyticsDenied, mayViewAnalytics } from "./access";
import { attentionList } from "./attention";
import { engagementFor } from "./engagement";
import { publishingNumbers } from "./numbers";
import { ownItems } from "./own-items";
import { blogTraffic } from "./traffic";

let fx: PublishFixture;
let custom: GuardSession;
let withAnalytics: GuardSession;

beforeAll(async () => {
  fx = await createPublishFixture();
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
  // A custom role that writes and drafts but has no "view analytics".
  const make = async (name: string, permissions: string[], email: string) => {
    const [role] = await fx.auth.db.insert(roles).values({ name, permissions }).returning();
    const m = await fx.memberWithRole(email, "viewer");
    return { ...m, role: { id: role!.id, key: null, name, permissions } } as unknown as GuardSession;
  };
  custom = await make("Drafter", ["blog.view", "blog.write", "social.draft"], "drafter@example.com");
  withAnalytics = await make(
    "Drafter plus",
    ["blog.view", "blog.write", "social.draft", "workspace.analytics"],
    "plus@example.com",
  );
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(socialAccounts);
});

describe("a custom role without view analytics", () => {
  it("is refused every analytics read, on the server", async () => {
    expect(mayViewAnalytics(custom)).toBe(false);
    expect(mayViewAnalytics(withAnalytics)).toBe(true);
    await expect(publishingNumbers(fx.publish, custom, { days: 30, app: null })).rejects.toThrow(
      AnalyticsDenied,
    );
    await expect(engagementFor(fx.publish, custom, { days: 30, app: null })).rejects.toThrow(AnalyticsDenied);
    await expect(blogTraffic(fx.publish, custom, { days: 30, settings: null })).rejects.toThrow(
      AnalyticsDenied,
    );
    await expect(publishingNumbers(fx.publish, withAnalytics, { days: 30, app: null })).resolves.toBeTruthy();
  });

  it("still gets the attention list and its own items, and nothing of other people's", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const mine = await saveSocialPost(fx.publish, custom, {
      mainText: "My draft",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    if (!mine.ok) throw new Error(mine.message);
    await saveSocialPost(fx.publish, fx.ownerGuard, {
      mainText: "Owner draft",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    const own = {
      appSlug: "gridora",
      date: "2026-12-01",
      status: "hidden" as const,
      authorId: custom.member.id,
      authorName: "Drafter",
    };
    await fx.auth.db.insert(posts).values([
      { ...own, slug: "mine", title: "My blog draft" },
      // Opened with "Write a post" and left untouched: not work that is still moving.
      { ...own, slug: "post", title: "" },
    ]);
    await expect(attentionList(fx.publish, custom, { zone: "Europe/Berlin" })).resolves.toMatchObject({
      items: [],
    });
    const items = await ownItems(fx.publish, custom);
    expect(items.map((i) => i.title).sort()).toEqual(["My blog draft", "My draft"]);
    expect(items.find((i) => i.title === "My draft")!.href).toBe(`/compose?post=${mine.id}`);
  });
});
