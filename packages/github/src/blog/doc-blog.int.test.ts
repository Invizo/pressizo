import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, docs, media, posts } from "@studio/core/db/schema";
import { createDoc, getDoc, lockDoc } from "@studio/core/docs/docs";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { storeSiteProfile } from "@studio/core/site/store";
import { REGISTRY_SITE } from "@studio/core/testing/site";
import { actorOf } from "./create";
import { convertDocToBlog, docToPostChanges } from "./doc-blog";

let fx: AuthFixture;
const session = (scope: string[] | null = null): GuardSession => ({
  member: { id: fx.ownerId, email: "owner@example.com", name: "Owner", appScope: scope },
  role: { id: "r", key: "owner", name: "Owner", permissions: ["blog.write", "blog.view", "marketing.docs"] },
});
const deps = () => ({ db: fx.db, timeZone: "Europe/Berlin" });
const make = async (input: Parameters<typeof createDoc>[2]) => {
  const made = await createDoc(fx.db, session(), input);
  if (!made.ok) throw new Error(made.message);
  return made.id;
};
const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

beforeAll(async () => {
  fx = await createAuthFixture();
  await storeSiteProfile(fx.db, REGISTRY_SITE, null);
  await fx.db
    .insert(apps)
    .values([
      { slug: "gridora", name: "Gridora", blogEnabled: true, inSite: true },
      { slug: "stackly", name: "Stackly", blogEnabled: true, inSite: true },
    ])
    .onConflictDoNothing();
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(docs);
  await fx.db.delete(posts);
  await fx.db.delete(media);
});

describe("a doc as a blog draft", () => {
  it("gives the draft its title, text and pictures, and shows the post in the doc", async () => {
    const file = { mimeType: "image/jpeg", sizeBytes: 1 };
    const [own, shared, other] = await fx.db
      .insert(media)
      .values([
        { ...file, storageKey: "own", fileName: "own.jpg", appSlug: "gridora" },
        { ...file, storageKey: "shared", fileName: "shared.jpg", appSlug: null },
        { ...file, storageKey: "other", fileName: "other.jpg", appSlug: "stackly" },
      ])
      .returning();
    const picture = (id: string) => ({ type: "picture", attrs: { media: id, alt: "A shelf" } });
    const content = [line("Count first."), picture(own!.id), picture(shared!.id), picture(other!.id)];
    const id = await make({ title: "Stock tips", body: { type: "doc", content } });
    expect(await docToPostChanges(fx.db, session(), id, "gridora")).toEqual({
      ok: true,
      changed: ["pictures"],
    });
    const made = await convertDocToBlog(deps(), session(), actorOf(session()), id, { app: "gridora" });
    if (!made.ok) throw new Error(made.message);
    expect(made.shown).toBe(true);
    const [post] = await fx.db.select().from(posts).where(eq(posts.id, made.id));
    expect(post).toMatchObject({ title: "Stock tips", status: "hidden", appSlug: "gridora" });
    expect(post!.body).toMatch(/^Count first\.\n\n!\[A shelf\]\(\S*gridora\S*own-\w{8}\.jpg\)/);
    expect(post!.body).toMatch(/gridora\S*shared-\w{8}\.jpg/);
    expect(post!.body).not.toContain("other");
    const doc = await getDoc(fx.db, session(), id);
    expect(doc!.body.content.at(-1)).toMatchObject({ type: "postLink", attrs: { post: made.id } });
  });

  it("needs a title and an app the member reaches, and leaves a locked doc as it is", async () => {
    const id = await make({ title: "" });
    const go = (who: GuardSession, doc: string, app: string) =>
      convertDocToBlog(deps(), who, actorOf(who), doc, { app });
    expect(await go(session(), id, "gridora")).toMatchObject({ ok: false, code: "title_required" });
    const locked = await make({ title: "Locked" });
    await lockDoc(fx.db, session(), locked, true);
    expect(await go(session(["stackly"]), locked, "gridora")).toMatchObject({ ok: false, status: 404 });
    expect(await go(session(), locked, "gridora")).toMatchObject({ ok: true, shown: false });
    expect((await getDoc(fx.db, session(), locked))!.version).toBe(0);
  });

  it("has names the member may read, and no title of a private doc", async () => {
    const secret = await make({ title: "Salary talk" });
    await fx.db
      .update(docs)
      .set({ privateTo: await fx.addMember("ben@example.com") })
      .where(eq(docs.id, secret));
    const plan = await make({ title: "The plan" });
    const mention = (id: string) => ({ type: "mention", attrs: { kind: "doc", id } });
    const content = [{ type: "paragraph", content: [mention(plan), mention(secret)] }];
    const id = await make({ title: "Names", body: { type: "doc", content } });
    const made = await convertDocToBlog(deps(), session(), actorOf(session()), id, { app: "gridora" });
    if (!made.ok) throw new Error(made.message);
    const [post] = await fx.db.select().from(posts).where(eq(posts.id, made.id));
    expect(post!.body).toBe("The plana doc\n");
  });
});
