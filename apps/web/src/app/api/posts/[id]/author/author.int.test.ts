import { apps, posts } from "@studio/core/db/schema";
import { listAuthors } from "@studio/core/blog/author";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../../testing/web-fixture";

let fx: WebFixture;
let postId: string;
let writer: SignedIn;
beforeAll(async () => {
  fx = await createWebFixture();
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop", blogEnabled: true },
    { slug: "blog", name: "Blog", blogEnabled: true },
  ]);
  writer = await fx.signIn("writer", ["shop"]);
  const [row] = await fx.auth.db
    .insert(posts)
    .values({ appSlug: "shop", slug: "first", title: "First", date: "2027-01-05", authorName: "Imported" })
    .returning();
  postId = row!.id;
});
afterAll(() => fx.close());

const give = async (who: SignedIn | null, memberId: unknown, id = postId) =>
  (await import("./route")).POST(
    fx.request(`/api/posts/${id}/author`, who, { method: "POST", body: JSON.stringify({ memberId }) }),
    { params: Promise.resolve({ id }) },
  );
const stored = async () => {
  const [row] = await fx.auth.temp.sql`select author_id, author_name from posts where id = ${postId}`;
  return [row!.author_id, row!.author_name];
};

describe("the author of a post", () => {
  it("is not changed without the permission, outside the member's apps or without the page's token", async () => {
    for (const role of ["writer", "viewer"] as const)
      expect([role, (await give(await fx.signIn(role), writer.memberId)).status]).toEqual([role, 403]);
    expect((await give(await fx.signIn("editor", ["blog"]), writer.memberId)).status).toBe(404);
    expect((await give(null, writer.memberId)).status).toBe(401);
    const editor = await fx.signIn("editor");
    expect((await give({ ...editor, csrf: "wrong" }, writer.memberId)).status).toBe(403);
    expect(await stored()).toEqual([null, "Imported"]);
  });

  it("can only be an active member who may write for that website", async () => {
    const editor = await fx.signIn("editor");
    const viewer = await fx.signIn("viewer");
    const elsewhere = await fx.signIn("writer", ["blog"]);
    const gone = await fx.signIn("writer");
    await fx.auth.temp.sql`update members set status = 'suspended' where id = ${gone.memberId}`;
    for (const who of [viewer.memberId, elsewhere.memberId, gone.memberId, "not-an-id", 7, undefined])
      expect((await give(editor, who)).status).toBe(422);
    expect(await stored()).toEqual([null, "Imported"]);

    const ids = (await listAuthors(fx.auth.db, "shop")).map((a) => a.id);
    expect(ids).toContain(writer.memberId);
    for (const who of [viewer, elsewhere, gone]) expect(ids).not.toContain(who.memberId);
  });

  it("is changed by an editor and noted in the activity, once", async () => {
    const editor = await fx.signIn("editor", ["shop"]);
    const res = await give(editor, writer.memberId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ author: { id: writer.memberId, name: "Test writer" } });
    expect(await stored()).toEqual([writer.memberId, "Test writer"]);
    expect((await give(editor, writer.memberId)).status).toBe(200);
    const log = await fx.auth.temp
      .sql`select member_id, target_id, details from activity_log where action = 'post.author_changed'`;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      member_id: editor.memberId,
      target_id: postId,
      details: { from: "Imported", to: "Test writer" },
    });
  });
});
