import { eq } from "drizzle-orm";
import { ReplaceStep } from "@tiptap/pm/transform";
import { Slice } from "@tiptap/pm/model";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { docs, docSteps, docVersions, notifications, roles, members } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { cleanUpDocs } from "./cleanup";
import { createDoc, getDoc, lockDoc } from "./docs";
import { docSchema, wordsOf, type DocJson } from "./schema";
import { addSteps, docNews, leaveDoc } from "./steps";
import {
  keepOwnText,
  keepQuietVersions,
  listVersions,
  readVersion,
  restoreVersion,
  VERSION_RULES,
} from "./versions";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
let id: string;
const A = "adapage0";
const B = "benpage0";
const start = new Date("2027-01-10T09:00:00Z");
const at = (minutes: number) => ({ now: new Date(start.getTime() + minutes * 60_000) });

const member = (memberId: string, name: string): GuardSession => ({
  member: { id: memberId, email: `${name.toLowerCase()}@example.com`, name, appScope: null },
  role: { id: "r", key: null, name: "Writer", permissions: ["marketing.docs", "marketing.manage"] },
});
const typed = (pos: number, text: string) =>
  new ReplaceStep(
    pos,
    pos,
    new Slice(
      docSchema().nodeFromJSON({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      }).firstChild!.content,
      0,
      0,
    ),
  ).toJSON() as unknown;
const text = async (session = ada) => wordsOf((await getDoc(fx.db, session, id))!.body);

beforeAll(async () => {
  fx = await createAuthFixture();
  ada = member(fx.ownerId, "Ada");
  const benId = await fx.addMember("ben@example.com");
  const [writer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
  await fx.db.update(members).set({ roleId: writer!.id, name: "Ben" }).where(eq(members.id, benId));
  ben = member(benId, "Ben");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(notifications);
  await fx.db.delete(docs);
  const made = await createDoc(fx.db, ada, { title: "Plan" }, at(0));
  id = made.ok ? made.id : "";
});

describe("steps", () => {
  it("change the text, count the version and keep the words for the search", async () => {
    const sent = await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Hello")] }, at(1));
    expect(sent).toEqual({ ok: true, version: 1 });
    const [row] = await fx.db.select().from(docs).where(eq(docs.id, id));
    expect(row).toMatchObject({ version: 1, plain: "Hello", updatedBy: ada.member.id, updatedAt: at(1).now });
  });

  it("let one of two win, and give the other what is missing", async () => {
    const both = await Promise.all([
      addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Ada")] }),
      addSteps(fx.db, ben, id, { version: 0, client: B, steps: [typed(1, "Ben")] }),
    ]);
    const behind = both.find((r) => !r.ok);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(behind).toMatchObject({ code: "behind", version: 1, steps: [{ step: { stepType: "replace" } }] });
    expect(await fx.db.select().from(docSteps)).toHaveLength(1);
  });

  it("are refused when they do not fit, and nothing is stored", async () => {
    const bad: unknown[] = [
      typed(400, "x"),
      { stepType: "nothing" },
      null,
      {
        stepType: "replace",
        from: 1,
        to: 1,
        slice: {
          content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:x" } }] }],
        },
      },
      { stepType: "replace", from: 0, to: 2 },
      { stepType: "replace", from: 0, to: 0, slice: { content: [{ type: "script" }] } },
    ];
    for (const step of bad)
      expect(
        await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [step] }),
        JSON.stringify(step),
      ).toMatchObject({ ok: false, status: 400 });
    for (const input of [
      { version: 5, client: A, steps: [typed(1, "x")] },
      { version: 0, client: "<b>", steps: [typed(1, "x")] },
      { version: 0, client: A, steps: [] },
    ])
      expect(await addSteps(fx.db, ada, id, input)).toMatchObject({ ok: false, status: 400 });
    expect(await text()).toBe("");
    expect(await fx.db.select().from(docSteps)).toHaveLength(0);
  });

  it("do not change a locked doc, one of somebody else, or one that is too large then", async () => {
    await lockDoc(fx.db, ada, id, true);
    const step = { version: 0, client: B, steps: [typed(1, "x")] };
    expect(await addSteps(fx.db, ben, id, step)).toMatchObject({ ok: false, code: "locked" });
    await lockDoc(fx.db, ada, id, false);
    expect(
      await addSteps(fx.db, ben, id, { ...step, steps: [typed(1, "x".repeat(2_000_001))] }),
    ).toMatchObject({ ok: false, status: 413 });
    const mine = await createDoc(fx.db, ada, { privateToMe: true });
    expect(mine.ok && (await addSteps(fx.db, ben, mine.id, step))).toMatchObject({ ok: false, status: 404 });
  });
});

describe("news", () => {
  it("brings the steps of the others, and who is there with their cursor", async () => {
    await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Hi")] }, at(0));
    await docNews(fx.db, ada, id, { since: 1, client: A, anchor: 3, head: 3 }, at(0));
    const news = await docNews(fx.db, ben, id, { since: 0, client: B }, at(0.1));
    expect(news).toMatchObject({
      ok: true,
      version: 1,
      steps: [{ step: { stepType: "replace" } }],
      others: [{ memberId: ada.member.id, anchor: 3, head: 3 }],
    });
    const later = await docNews(fx.db, ben, id, { since: 1, client: B }, at(2));
    expect(later).toMatchObject({ ok: true, steps: [], others: [] });
  });

  it("does not let one member speak for the page of another", async () => {
    await docNews(fx.db, ada, id, { since: 0, client: A, head: 1 }, at(0));
    await docNews(fx.db, ben, id, { since: 0, client: A, head: 9 }, at(0));
    await leaveDoc(fx.db, ben, id, A);
    const news = await docNews(fx.db, ben, id, { since: 0, client: B }, at(0));
    expect(news.ok && news.others).toMatchObject([{ memberId: ada.member.id, head: 1 }]);
    await leaveDoc(fx.db, ada, id, A);
    const gone = await docNews(fx.db, ben, id, { since: 0, client: B }, at(0));
    expect(gone.ok && gone.others).toEqual([]);
  });

  it("never tells the number of a page to others, so nobody can write in its name", async () => {
    await docNews(fx.db, ada, id, { since: 0, client: A }, at(0));
    await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Ada")] }, at(0));
    const own = await docNews(fx.db, ada, id, { since: 0, client: A }, at(0));
    expect(own.ok && own.steps[0]?.client).toBe(A);
    const news = await docNews(fx.db, ben, id, { since: 0, client: B }, at(0));
    const behind = await addSteps(fx.db, ben, id, { version: 0, client: B, steps: [typed(1, "Ben")] }, at(0));
    expect(news).toMatchObject({ others: [{ memberId: ada.member.id }], steps: [{}] });
    expect(behind).toMatchObject({ code: "behind", steps: [{}] });
    expect(JSON.stringify([news, behind])).not.toContain(A);
  });

  it("refuse what a doc cannot hold, whatever kind of step brings it", async () => {
    await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Hello")] }, at(0));
    const mark = (href: string) => ({
      stepType: "addMark",
      mark: { type: "link", attrs: { href } },
      from: 1,
      to: 4,
    });
    const send = (step: unknown) => addSteps(fx.db, ada, id, { version: 1, client: A, steps: [step] }, at(1));
    for (const step of [
      mark("javascript:alert(1)"),
      { stepType: "attr", pos: 0, attr: "id", value: "<script>" },
      {
        stepType: "replace",
        from: 1,
        to: 1,
        slice: { content: [{ type: "mention", attrs: { kind: "doc", id: "2027-01-01" } }] },
      },
    ])
      expect(await send(step), JSON.stringify(step)).toMatchObject({ ok: false, status: 400 });
    expect(await send(mark("https://example.com"))).toMatchObject({ ok: true });
  });

  it("says when somebody was away too long, and keeps their text as a version", async () => {
    await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Team")] }, at(0));
    await cleanUpDocs(fx.db, at(3 * 24 * 60).now);
    expect(await docNews(fx.db, ben, id, { since: 0, client: B })).toMatchObject({
      ok: false,
      code: "too_far",
    });
    expect(
      await addSteps(fx.db, ben, id, { version: 0, client: B, steps: [typed(1, "Mine")] }),
    ).toMatchObject({ ok: false, code: "too_far" });
    const own: DocJson = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Mine" }] }],
    };
    expect(await keepOwnText(fx.db, ben, id, own)).toMatchObject({ ok: true });
    expect(await listVersions(fx.db, ada, id)).toMatchObject([{ own: true, by: "Ben" }]);
    expect(await text()).toBe("Team");
  });
});

it("keeps the versions of the team when somebody sends many texts of their own", async () => {
  await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [typed(1, "Team")] }, at(0));
  await keepQuietVersions(fx.db, at(10).now);
  const own = (words: string): DocJson => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: words }] }],
  });
  await keepOwnText(fx.db, ada, id, own("Of Ada"), at(11));
  for (let i = 0; i < 12; i++) await keepOwnText(fx.db, ben, id, own(`Of Ben ${i}`), at(12 + i));
  const kept = (await listVersions(fx.db, ada, id))!;
  expect(kept.filter((v) => !v.own)).toHaveLength(1);
  expect(kept.filter((v) => v.own && v.by !== "Ben")).toHaveLength(1);
  const ofBen = kept.filter((v) => v.own && v.by === "Ben");
  expect(ofBen).toHaveLength(VERSION_RULES.keepOwn);
  expect(ofBen[0]?.createdAt).toEqual(at(23).now);
});

describe("mentions", () => {
  const naming = (memberId: string, block = "block001") => {
    const doc = docSchema().nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { id: block },
          content: [{ type: "mention", attrs: { kind: "person", id: memberId } }],
        },
      ],
    });
    return { stepType: "replace", from: 0, to: 0, slice: { content: doc.toJSON().content } };
  };
  const notices = () => fx.db.select().from(notifications);

  it("send one notice that leads to the block", async () => {
    await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [naming(ben.member.id)] });
    await addSteps(fx.db, ada, id, { version: 1, client: A, steps: [typed(1, "x")] });
    await addSteps(fx.db, ada, id, { version: 2, client: A, steps: [naming(ada.member.id, "block002")] });
    expect(await notices()).toMatchObject([
      {
        memberId: ben.member.id,
        kind: "doc.mention",
        message: 'Ada mentioned you in "Plan".',
        link: `/docs/${id}#b-block001`,
      },
    ]);
  });

  it("send none from a private doc, and none to somebody who may not open docs", async () => {
    const mine = await createDoc(fx.db, ada, { privateToMe: true });
    if (mine.ok)
      await addSteps(fx.db, ada, mine.id, { version: 0, client: A, steps: [naming(ben.member.id)] });
    const viewer = await fx.addMember("viewer@example.com");
    await addSteps(fx.db, ada, id, { version: 0, client: A, steps: [naming(viewer)] });
    expect(await notices()).toEqual([]);
  });
});

describe("versions", () => {
  const type = (version: number, word: string, minutes: number) =>
    addSteps(fx.db, ada, id, { version, client: A, steps: [typed(1, word)] }, at(minutes));

  it("are kept once a doc rested for five minutes, and only when it changed", async () => {
    await type(0, "one ", 0);
    expect(await keepQuietVersions(fx.db, at(4).now)).toBe(0);
    expect(await keepQuietVersions(fx.db, at(5).now)).toBe(1);
    expect(await keepQuietVersions(fx.db, at(20).now)).toBe(0);
    expect(await listVersions(fx.db, ben, id)).toMatchObject([{ title: "Plan", own: false }]);
  });

  it("come back, and the text from before is one too", async () => {
    await type(0, "old", 0);
    await keepQuietVersions(fx.db, at(6).now);
    await type(1, "new ", 7);
    const [old] = (await listVersions(fx.db, ada, id))!;
    expect(await restoreVersion(fx.db, ben, id, old!.id, at(8))).toMatchObject({ ok: true });
    expect(await text()).toBe("old");
    const all = (await listVersions(fx.db, ada, id))!;
    expect(all).toHaveLength(2);
    expect(wordsOf((await readVersion(fx.db, ada, id, all[0]!.id))!.body)).toBe("new old");
    // A page that is open gets it as steps.
    const news = await docNews(fx.db, ben, id, { since: 2 });
    expect(news.ok && news.steps.length).toBeGreaterThan(0);
  });

  it("are at most 50, the newest", async () => {
    for (let i = 0; i < 53; i++) {
      await type(i, "x", i * 10);
      await keepQuietVersions(fx.db, at(i * 10 + 6).now);
    }
    const rows = await fx.db.select().from(docVersions).where(eq(docVersions.docId, id));
    expect(rows).toHaveLength(50);
    expect(Math.min(...rows.map((r) => r.createdAt.getTime()))).toBe(at(3 * 10 + 6).now.getTime());
  });

  it("of a private doc are nobody else's", async () => {
    const mine = await createDoc(fx.db, ada, { privateToMe: true });
    if (!mine.ok) throw new Error();
    await addSteps(fx.db, ada, mine.id, { version: 0, client: A, steps: [typed(1, "x")] }, at(0));
    await keepQuietVersions(fx.db, at(9).now);
    const [version] = (await listVersions(fx.db, ada, mine.id))!;
    expect(await listVersions(fx.db, ben, mine.id)).toBeNull();
    expect(await readVersion(fx.db, ben, mine.id, version!.id)).toBeNull();
    expect(await readVersion(fx.db, ada, id, version!.id)).toBeNull();
  });
});
