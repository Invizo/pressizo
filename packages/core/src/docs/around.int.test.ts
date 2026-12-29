import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, docs, ideas, media, members, notifications, posts, roles, socialPosts } from "../db/schema";
import { mediaUsage, usageFor } from "../media/service";
import type { GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { addComment, deleteComment, listComments, openCommentCount, settleComment } from "./comments";
import { createDoc, getDoc, listDocs, lockDoc, renameDoc } from "./docs";
import { docNames } from "./names";
import { ideaKey, refsIn, unitsOf, type DocJson } from "./schema";
import { copyDoc, createFromTemplate, deleteTemplate, keepAsTemplate, listTemplates } from "./templates";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
const ALL: Permission[] = ["marketing.docs", "marketing.manage", "blog.view", "blog.write", "social.draft"];
const member = (
  id: string,
  name: string,
  appScope: string[] | null = null,
  permissions = ALL,
): GuardSession => ({
  member: { id, email: `${name.toLowerCase()}@example.com`, name, appScope },
  role: { id: "r", key: null, name: "Role", permissions },
});
const p = (id: string, ...content: object[]) => ({ type: "paragraph", attrs: { id }, content });
const words = (text: string) => ({ type: "text", text });
const doc = (...content: object[]) => ({ type: "doc", content }) as DocJson;
async function make(session: GuardSession, input: Parameters<typeof createDoc>[2]) {
  const made = await createDoc(fx.db, session, input);
  if (!made.ok) throw new Error(made.message);
  return made.id;
}

beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true, socialEnabled: true },
    { slug: "stackly", name: "Stackly", blogEnabled: true, socialEnabled: true },
  ]);
  ada = member(fx.ownerId, "Ada");
  const benId = await fx.addMember("ben@example.com");
  const [writer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
  await fx.db.update(members).set({ roleId: writer!.id, name: "Ben" }).where(eq(members.id, benId));
  ben = member(benId, "Ben", ["gridora"]);
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(notifications);
  await fx.db.delete(docs);
  await fx.db.delete(ideas);
  await fx.db.delete(posts);
  await fx.db.delete(socialPosts);
});

describe("names in a doc", () => {
  const post = async (appSlug: string, title: string) =>
    (
      await fx.db
        .insert(posts)
        .values({ appSlug, slug: title.toLowerCase().replace(/ /g, "-"), title, date: "2027-01-01" })
        .returning()
    )[0]!;
  const mention = (kind: string, id: string) => ({ type: "mention", attrs: { kind, id } });

  it("follow what they name", async () => {
    const other = await make(ada, { title: "Old name" });
    const list = await make(ada, { title: "Events" });
    const news = await post("gridora", "Gridora news");
    const body = doc(
      p("block001", mention("person", ben.member.id), mention("doc", other), mention("blog", news.id)),
      { type: "tableView", attrs: { id: "block002", table: list } },
    );
    await renameDoc(fx.db, ada, other, "New name");
    await fx.db.update(posts).set({ status: "visible" }).where(eq(posts.id, news.id));
    expect(await docNames(fx.db, ben, refsIn(body))).toMatchObject({
      people: { [ben.member.id]: { state: "ok", name: "Ben" } },
      docs: { [other]: { state: "ok", title: "New name" }, [list]: { state: "ok", title: "Events" } },
      blog: { [news.id]: { state: "ok", title: "Gridora news", status: "visible" } },
    });
  });

  it("say no title of what the reader may not see, and call a private doc gone", async () => {
    const secret = await make(ada, { title: "Salary talk", privateToMe: true });
    const news = await post("stackly", "Stackly secret");
    const [draft] = await fx.db
      .insert(socialPosts)
      .values({ mainText: "Social secret", authorId: ada.member.id })
      .returning();
    const [deleted] = await fx.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "x",
        title: "Deleted secret",
        date: "2027-01-01",
        deletedAt: new Date(),
      })
      .returning();
    const refs = refsIn(
      doc(
        p("block001", mention("doc", secret), mention("doc", fx.ownerId), mention("blog", news.id)),
        p("block002", mention("social", draft!.id), mention("blog", deleted!.id)),
      ),
    );
    const names = await docNames(fx.db, ben, refs);
    expect(names).toMatchObject({
      docs: { [secret]: { state: "gone" }, [fx.ownerId]: { state: "gone" } },
      blog: { [news.id]: { state: "not_allowed" }, [deleted!.id]: { state: "gone" } },
      social: { [draft!.id]: { state: "not_allowed" } },
    });
    expect(JSON.stringify(names)).not.toMatch(/secret|Salary/i);
    const reader = member(ben.member.id, "Ben", null, ["marketing.docs"]);
    expect(await docNames(fx.db, reader, refs)).toMatchObject({
      blog: { [news.id]: { state: "not_allowed" } },
      social: { [draft!.id]: { state: "not_allowed" } },
    });
  });

  it("show the ideas of a topic as they are in the content plan", async () => {
    await fx.db.insert(ideas).values([
      {
        text: "**Count** the shelves",
        topics: ["tips"],
        appSlug: "gridora",
        plannedOn: "2027-03-14",
        plannedExact: true,
      },
      { text: "Later", topics: ["tips"], appSlug: "stackly", plannedOn: "2027-04-01" },
      { text: "Other", topics: ["news"] },
    ]);
    const all = { app: null, month: null, topic: "tips" };
    const march = { app: null, month: "2027-03", topic: "tips" };
    const foreign = { app: "stackly", month: null, topic: null };
    const refs = { ...refsIn(doc(p("block001"))), ideas: [all, march, foreign] };
    const names = (await docNames(fx.db, ben, refs)).ideas;
    expect(names[ideaKey(all)]).toMatchObject({
      state: "ok",
      ideas: [{ text: "Count the shelves", stage: "idea", plannedOn: "2027-03-14" }],
    });
    expect(names[ideaKey(foreign)]).toEqual({ state: "not_allowed" });
    const adas = (await docNames(fx.db, ada, refs)).ideas;
    expect(adas[ideaKey(all)]).toMatchObject({ ideas: [{ text: "Count the shelves" }, { text: "Later" }] });
    expect(adas[ideaKey(march)]).toMatchObject({ ideas: [{ text: "Count the shelves" }] });
  });
});

describe("comments", () => {
  const body = doc(p("block001", words("The first line")), p("block002", words("The second line")));
  const add = async (session: GuardSession, id: string, input: Parameters<typeof addComment>[3]) => {
    const made = await addComment(fx.db, session, id, input);
    if (!made.ok) throw new Error(made.message);
    return made.id;
  };

  it("quote the block, are answered and settled, and stay readable", async () => {
    const id = await make(ada, { title: "Plan", body });
    const first = await add(ben, id, { blockId: "block002", text: " Is this so? " });
    await add(ada, id, { parentId: first, text: "Yes" });
    expect(await openCommentCount(fx.db, ada, id)).toBe(1);
    await settleComment(fx.db, ada, id, first, true);
    expect(await openCommentCount(fx.db, ada, id)).toBe(0);
    expect(await listComments(fx.db, ben, id)).toMatchObject([
      { quote: "The second line", text: "Is this so?", by: "Ben", mine: true, settled: true },
      { parentId: first, text: "Yes", by: "owner@example.com", mine: false },
    ]);
    await add(ben, id, { parentId: first, text: "Wait" });
    expect(await openCommentCount(fx.db, ada, id)).toBe(1);
  });

  it("tell the writer of the doc and everybody in the thread, once", async () => {
    const id = await make(ada, { title: "Plan", body });
    const first = await add(ben, id, { text: "One" });
    await add(ben, id, { text: "Two" });
    const told = await fx.db.select().from(notifications);
    expect(told).toMatchObject([
      { memberId: ada.member.id, kind: "doc.comment", message: 'Ben commented in "Plan".' },
    ]);
    await add(ada, id, { parentId: first, text: "Answer" });
    expect((await fx.db.select().from(notifications)).map((n) => n.memberId).sort()).toEqual(
      [ada.member.id, ben.member.id].sort(),
    );
  });

  it("work in a locked doc, and not in one of somebody else", async () => {
    const id = await make(ada, { title: "Plan", body });
    await lockDoc(fx.db, ada, id, true);
    expect(await addComment(fx.db, ben, id, { text: "x" })).toMatchObject({ ok: true });
    expect(await addComment(fx.db, ben, id, { text: "  " })).toMatchObject({ ok: false, status: 400 });
    const mine = await make(ada, { privateToMe: true });
    expect(await addComment(fx.db, ben, mine, { text: "x" })).toMatchObject({ ok: false, status: 404 });
    expect(await listComments(fx.db, ben, mine)).toBeNull();
    const kept = await add(ada, id, { text: "mine" });
    expect(await deleteComment(fx.db, ben, id, kept)).toMatchObject({ ok: false, status: 409 });
    expect(await deleteComment(fx.db, ada, id, kept)).toMatchObject({ ok: true });
  });
});

describe("templates", () => {
  it("make a copy that stays as it is when the template changes or goes", async () => {
    const task = (checked: boolean) =>
      doc({
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { id: "item0001", checked },
            content: [p("x", words("Ask"))].map(({ attrs: _, ...n }) => n),
          },
        ],
      });
    const source = await make(ada, { title: "Weekly", body: task(true) });
    const kept = await keepAsTemplate(fx.db, ada, source, "Weekly");
    if (!kept.ok) throw new Error();
    const made = await createFromTemplate(fx.db, ben, kept.id, { title: "This week" });
    if (!made.ok) throw new Error();
    const copy = async () => (await getDoc(fx.db, ben, made.id))!.body;
    const number = unitsOf(await copy())[0]!.id;
    // A number of its own, so a comment on it does not point at the doc it came from.
    expect(number).toMatch(/^[a-z0-9]{10}$/);
    expect(await copy()).toEqual(
      doc({
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { id: number, checked: false },
            content: [{ type: "paragraph", content: [words("Ask")] }],
          },
        ],
      }),
    );
    const before = await copy();
    const other = await make(ada, { title: "x", body: doc(p("block001", words("New"))) });
    expect(await keepAsTemplate(fx.db, ada, other, "weekly ")).toMatchObject({ id: kept.id, replaced: true });
    expect((await listTemplates(fx.db)).filter((t) => t.own).map((t) => t.title)).toEqual(["weekly"]);
    expect(await deleteTemplate(fx.db, ben, kept.id)).toMatchObject({ ok: true });
    expect(await deleteTemplate(fx.db, ben, "studio:brief")).toMatchObject({ ok: false, status: 404 });
    expect(await copy()).toEqual(before);
  });

  it("of the Studio make a doc too, and a private doc of somebody else makes none", async () => {
    const made = await createFromTemplate(fx.db, ada, "studio:brief", {});
    expect(made.ok).toBe(true);
    expect(await createFromTemplate(fx.db, ada, "studio:nothing", {})).toMatchObject({
      ok: false,
      status: 404,
    });
    const mine = await make(ada, { privateToMe: true });
    expect(await keepAsTemplate(fx.db, ben, mine, "x")).toMatchObject({ ok: false, status: 404 });
  });

  it("ask before the text of a private doc is there for the team", async () => {
    const mine = await make(ada, {
      title: "Pay",
      privateToMe: true,
      body: doc(p("block001", words("Secret"))),
    });
    const asked = await keepAsTemplate(fx.db, ada, mine, "Pay");
    expect(asked).toMatchObject({ ok: false, status: 409, code: "will_be_shared" });
    expect((await listTemplates(fx.db)).some((t) => t.title === "Pay")).toBe(false);
    expect(await keepAsTemplate(fx.db, ada, mine, "Pay", true)).toMatchObject({ ok: true });
  });
});

it("copies a doc to the place right after it, with numbers of its own", async () => {
  const first = await make(ada, { title: "Plan", body: doc(p("block001", words("Text")), p("block001")) });
  await make(ada, { title: "Later" });
  const made = await copyDoc(fx.db, ben, first);
  if (!made.ok) throw new Error();
  const order = (await listDocs(fx.db, ada)).filter((d) => !d.parentId).map((d) => d.title);
  expect(order.slice(order.indexOf("Plan"), order.indexOf("Plan") + 3)).toEqual([
    "Plan",
    "Plan (copy)",
    "Later",
  ]);
  const ids = unitsOf((await getDoc(fx.db, ben, made.id))!.body).map((u) => u.id);
  expect(ids).not.toContain("block001");
  expect(new Set(ids).size).toBe(2);
  const mine = await make(ada, { privateToMe: true });
  expect(await copyDoc(fx.db, ben, mine)).toMatchObject({ ok: false, status: 404 });
  const again = await copyDoc(fx.db, ada, mine);
  expect((await listDocs(fx.db, ben)).some((d) => again.ok && d.id === again.id)).toBe(false);
});

it("names a doc as a place of use of a file, and only counts a private one", async () => {
  const [file] = await fx.db
    .insert(media)
    .values({ storageKey: "k", fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 1 })
    .returning();
  const body = doc({ type: "picture", attrs: { media: file!.id, alt: "" } });
  await make(ada, { title: "Team plan", body });
  await make(ada, { title: "Secret plan", body, privateToMe: true });
  const usage = await mediaUsage(fx.db, file!);
  expect(usage.blocking).toEqual([]);
  expect((await usageFor(fx.db, ada, usage)).items).toHaveLength(2);
  const seen = await usageFor(fx.db, member(ben.member.id, "Ben"), usage);
  expect(seen).toMatchObject({ items: [{ kind: "doc", label: "Team plan" }], elsewhere: 1 });
  const without = await usageFor(fx.db, member(ben.member.id, "Ben", null, ["blog.view"]), usage);
  expect(without).toMatchObject({ items: [], elsewhere: 2 });
});
