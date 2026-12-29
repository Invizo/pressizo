import { apps, ideas, posts } from "@studio/core/db/schema";
import { BODY_MAX } from "@studio/core/blog/draft";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../../testing/web-fixture";

let fx: WebFixture;
let writer: SignedIn;
let postId: string;
beforeAll(async () => {
  fx = await createWebFixture();
  await fx.auth.db.insert(apps).values({ slug: "shop", name: "Shop", blogEnabled: true });
  writer = await fx.signIn("writer");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.db.delete(posts);
  const [row] = await fx.auth.db
    .insert(posts)
    .values({ appSlug: "shop", slug: "first", title: "First", date: "2027-01-05", draftBody: "Before" })
    .returning();
  postId = row!.id;
});

const save = async (sent: unknown) => {
  const res = await (
    await import("./route")
  ).PUT(fx.request(`/api/posts/${postId}/draft`, writer, { method: "PUT", body: JSON.stringify(sent) }), {
    params: Promise.resolve({ id: postId }),
  });
  return { status: res.status, answer: (await res.json()) as { error?: string; message?: string } };
};
const stored = async () => {
  const [row] = await fx.auth.temp.sql`select draft_body from posts where id = ${postId}`;
  return row!.draft_body as string;
};

describe("a long draft", () => {
  it.each([
    ["60,000 characters", "A sentence of a long post. ".repeat(2_223)],
    ["the longest text, all line breaks", "\n".repeat(BODY_MAX)],
    ["the longest text, all quotation marks", '"'.repeat(BODY_MAX)],
    ["the longest text in Bangla", "আ".repeat(BODY_MAX)],
  ])("is saved whole: %s", async (_name, body) => {
    expect(await save({ body, fields: { title: "First" } })).toMatchObject({ status: 200 });
    expect((await stored()) === body).toBe(true);
  });

  it.each([
    ["one character", "x".repeat(BODY_MAX + 1)],
    ["more than is read at all", "x".repeat(BODY_MAX * 4)],
  ])("that is too long by %s is refused as that, and the draft stays", async (_name, body) => {
    const { status, answer } = await save({ body, fields: {} });
    expect([status, answer.error]).toEqual([413, "too_long"]);
    expect(answer.message).toMatch(/too long to save/);
    expect(await stored()).toBe("Before");
  });

  it("without a text is still named as that", async () => {
    const { status, answer } = await save({ fields: {} });
    expect([status, answer.message]).toEqual([400, "The text is missing."]);
  });
});

describe("a long text written with AI", () => {
  const make = async (body: string) => {
    const [idea] = await fx.auth.db.insert(ideas).values({ text: "Stock tips", appSlug: "shop" }).returning();
    const res = await (
      await import("../../../ideas/[id]/to-post/route")
    ).POST(
      fx.request(`/api/ideas/${idea!.id}/to-post`, writer, {
        method: "POST",
        body: JSON.stringify({ draft: { title: "Count stock", description: "Three checks.", body } }),
      }),
      { params: Promise.resolve({ id: idea!.id }) },
    );
    const [made] = await fx.auth.temp.sql`
      select p.title, p.body from ideas i join posts p on p.id = i.post_id where i.id = ${idea!.id}`;
    return { status: res.status, answer: (await res.json()) as { error?: string }, made };
  };

  it("becomes the post, not the short idea", async () => {
    const body = `## Shelves\n\n${"Count every shelf. ".repeat(1_600)}`.trim();
    const { status, made } = await make(body);
    expect(status).toBe(200);
    expect(made).toEqual({ title: "Count stock", body: `${body}\n` });
  });

  it.each([BODY_MAX + 1, BODY_MAX * 4])("of %i characters makes no post", async (length) => {
    const { status, answer, made } = await make("x".repeat(length));
    expect([status, answer.error, made]).toEqual([413, "too_long", undefined]);
  });
});
