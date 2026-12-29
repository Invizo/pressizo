import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, docComments, docs, rateLimitCounters } from "@studio/core/db/schema";
import { addComment, listComments } from "@studio/core/docs/comments";
import { createDoc, deleteDoc, getDoc, lockDoc, type NewDoc } from "@studio/core/docs/docs";
import type { DocJson } from "@studio/core/docs/schema";
import { listVersions } from "@studio/core/docs/versions";
import { writeBrief } from "@studio/core/plan/brief-doc";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let full: string;
let reading: string;
let posting: string;
let writer: string;
const NOTHING_THERE = "00000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  fx = await createStudioFixture();
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
  full = (await fx.token({ scopes: ["read", "write", "docs"] })).token;
  reading = (await fx.token({ scopes: ["docs"] })).token;
  posting = (await fx.token({ scopes: ["read", "write", "publish"] })).token;
  writer = (await fx.token({ role: "writer", scopes: ["write", "docs"] })).token;
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.db.delete(docs);
  await fx.auth.db.delete(rateLimitCounters);
  await fx.settings({ readOnly: false });
});

const make = async (input: NewDoc) => {
  const made = await createDoc(fx.auth.db, fx.ownerGuard, input);
  if (!made.ok) throw new Error(made.message);
  return made.id;
};
const paragraph = (id: string, text: string) => ({
  type: "paragraph",
  attrs: { id },
  content: [{ type: "text", text }],
});
const body = (...content: object[]) => ({ type: "doc", content }) as DocJson;
const refused = async (token: string, name: string, input: unknown) => {
  const result = await fx.call(token, name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, code: result.error.code, message: result.error.message };
};
const titles = (list: Record<string, unknown>) => (list.items as { title: string }[]).map((d) => d.title);

describe("docs for connected tools", () => {
  it("are written, listed, found and read as Markdown", async () => {
    const guide = await fx.ok(full, "create_doc", {
      title: "Launch guide",
      text: "# Before\n\nBook the **photographer**.\n\n- [ ] Write the brief",
    });
    expect(guide.studioUrl).toContain(`/docs/${guide.id}`);
    const inside = await fx.ok(writer, "create_doc", { title: "Checklist", parentId: guide.id });
    const list = await fx.ok(reading, "list_docs");
    expect(titles(list).sort()).toEqual(["Checklist", "Launch guide"]);
    expect(list.items.find((d: { id: string }) => d.id === inside.id).parentId).toBe(guide.id);

    const found = await fx.ok(reading, "list_docs", { search: "photographer" });
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ id: guide.id, excerpt: expect.stringContaining("photographer") });

    const read = await fx.ok(reading, "get_doc", { id: guide.id });
    expect(read).toMatchObject({ title: "Launch guide", path: [], locked: false, revision: guide.revision });
    expect(read.text).toContain("Book the **photographer**.");
    expect(read.text).toContain("- [ ] Write the brief");
    expect((await fx.ok(reading, "get_doc", { id: inside.id })).path).toEqual([
      { id: guide.id, title: "Launch guide" },
    ]);
  });

  it("are changed with the revision that was read, and the text from before can be brought back", async () => {
    const { id, revision } = await fx.ok(full, "create_doc", { title: "Prices", text: "Ten euro." });
    const next = await fx.ok(full, "update_doc", { id, revision, title: "New prices", text: "Twelve euro." });
    expect(next.revision).not.toBe(revision);
    expect(await fx.ok(full, "get_doc", { id })).toMatchObject({
      title: "New prices",
      text: "Twelve euro.",
      revision: next.revision,
    });
    const versions = await listVersions(fx.auth.db, fx.ownerGuard, id);
    expect(versions).toHaveLength(1);
    // Somebody else wrote since.
    expect(await refused(full, "update_doc", { id, revision, text: "Nine euro." })).toMatchObject({
      status: 409,
      code: "conflict",
    });
    expect((await fx.ok(full, "get_doc", { id })).text).toBe("Twelve euro.");
  });

  it("keep the comments on what a tool leaves as it is", async () => {
    const id = await make({
      title: "Plan",
      body: body(paragraph("block001", "Stays."), paragraph("block002", "Goes.")),
    });
    expect(
      await addComment(fx.auth.db, fx.ownerGuard, id, { text: "Good point", blockId: "block001" }),
    ).toMatchObject({ ok: true });
    const { revision } = await fx.ok(full, "get_doc", { id });
    await fx.ok(full, "update_doc", { id, revision, text: "Stays.\n\nIs new." });
    const doc = await getDoc(fx.auth.db, fx.ownerGuard, id);
    expect(doc!.body.content[0]).toMatchObject({ attrs: { id: "block001" } });
    expect(await listComments(fx.auth.db, fx.ownerGuard, id)).toMatchObject([{ blockId: "block001" }]);
    expect(await fx.auth.db.select().from(docComments)).toHaveLength(1);
  });

  it("take more text at the end without a revision", async () => {
    const { id } = await fx.ok(full, "create_doc", { title: "Notes", text: "One." });
    await fx.ok(full, "add_to_doc", { id, text: "Two." });
    await fx.ok(writer, "add_to_doc", { id, text: "## Three" });
    expect((await fx.ok(full, "get_doc", { id })).text).toBe("One.\n\nTwo.\n\n## Three");
  });

  it("cannot be changed while they are locked", async () => {
    const { id } = await fx.ok(full, "create_doc", { title: "Rules", text: "Final." });
    expect(await lockDoc(fx.auth.db, fx.ownerGuard, id, true)).toMatchObject({ ok: true });
    const { revision, locked } = await fx.ok(full, "get_doc", { id });
    expect(locked).toBe(true);
    for (const [name, input] of [
      ["update_doc", { id, revision, text: "Not final." }],
      ["update_doc", { id, revision, title: "Other" }],
      ["add_to_doc", { id, text: "More." }],
    ] as const)
      expect((await refused(full, name, input)).message).toMatch(/locked/i);
    expect((await fx.ok(full, "get_doc", { id })).text).toBe("Final.");
  });
});

describe("what a tool does not reach", () => {
  it("is a private doc, also one of the member it acts for", async () => {
    const secret = await make({
      title: "Salary talk",
      privateToMe: true,
      body: body(paragraph("block001", "Secret number")),
    });
    const revision = (await fx.ok(full, "create_doc", { title: "Open" })).revision;
    const missing = await refused(full, "get_doc", { id: NOTHING_THERE });
    expect(missing).toMatchObject({ status: 404, code: "not_found" });
    for (const [name, input] of [
      ["get_doc", { id: secret }],
      ["update_doc", { id: secret, revision, text: "x" }],
      ["add_to_doc", { id: secret, text: "x" }],
      ["create_doc", { title: "Inside", parentId: secret }],
    ] as const)
      expect(await refused(full, name, input)).toEqual(
        name === "create_doc" ? expect.objectContaining({ status: 404 }) : missing,
      );
    expect(titles(await fx.ok(full, "list_docs"))).toEqual(["Open"]);
    expect(titles(await fx.ok(full, "list_docs", { search: "secret" }))).toEqual([]);
    expect(titles(await fx.ok(full, "list_docs", { search: "salary" }))).toEqual([]);

    // A link to it in a doc of the team does not say its title.
    const open = await make({
      title: "Links",
      body: body({
        type: "paragraph",
        attrs: { id: "block001" },
        content: [
          { type: "text", text: "See " },
          { type: "mention", attrs: { kind: "doc", id: secret } },
        ],
      }),
    });
    expect(JSON.stringify(await fx.ok(full, "get_doc", { id: open }))).not.toContain("Salary");
  });

  it("is any doc without the scope for docs, and the answer names it", async () => {
    const id = await make({ title: "Team prices" });
    for (const [name, input] of [
      ["list_docs", {}],
      ["get_doc", { id }],
      ["create_doc", { title: "x" }],
      ["add_to_doc", { id, text: "x" }],
    ] as const) {
      const answer = await refused(posting, name, input);
      expect(answer).toMatchObject({ status: 403, code: "insufficient_scope" });
      expect(answer.message).toContain('"docs"');
    }
    // Nor does the activity log tell the title.
    expect(JSON.stringify(await fx.ok(posting, "list_activity"))).not.toContain("Team prices");
    expect(JSON.stringify(await fx.ok(full, "list_activity"))).toContain("Team prices");
  });

  it("is the brief of an idea without that scope, and with it the idea names the doc", async () => {
    const { id } = await fx.ok(full, "create_idea", { text: "Winter tyres" });
    const brief = await writeBrief(fx.auth.db, fx.ownerGuard, id);
    if (!brief.ok) throw new Error(brief.message);
    const briefId = async (token: string) => (await fx.ok(token, "list_ideas")).items[0].briefId;
    expect(await briefId(full)).toBe(brief.id);
    expect(await briefId(posting)).toBeNull();
    expect((await fx.ok(full, "get_doc", { id: brief.id })).text).toContain("Winter tyres");
  });

  it("is a change with the scope for docs alone, or while tools may only read", async () => {
    const id = await make({ title: "Team" });
    expect(await refused(reading, "add_to_doc", { id, text: "x" })).toMatchObject({
      code: "insufficient_scope",
      message: expect.stringContaining('"write"'),
    });
    await fx.settings({ readOnly: true });
    expect(await refused(full, "add_to_doc", { id, text: "x" })).toMatchObject({ code: "tools_read_only" });
    expect((await fx.ok(full, "get_doc", { id })).title).toBe("Team");
  });

  it("is anything for a role that does not work with docs", async () => {
    const viewer = (await fx.token({ role: "viewer", scopes: ["read", "docs"] })).token;
    expect(await refused(viewer, "list_docs", {})).toMatchObject({ status: 403, code: "forbidden" });
  });
});

describe("what the page can do with docs, a tool can do too", () => {
  const words = async (id: string) => (await fx.ok(full, "get_doc", { id })).text as string;

  it("starts a doc from a template, keeps one as a template and deletes it", async () => {
    const templates = await fx.ok(reading, "list_doc_templates");
    const brief = templates.items.find((t: { id: string }) => t.id === "studio:brief");
    expect(brief).toMatchObject({ own: false, title: expect.any(String) });
    expect((await fx.ok(reading, "get_doc_template", { id: brief.id })).text.length).toBeGreaterThan(20);
    const { id } = await fx.ok(full, "create_doc", { title: "Autumn", template: brief.id });
    expect(await words(id)).toBe((await fx.ok(reading, "get_doc_template", { id: brief.id })).text);
    expect(
      await refused(full, "create_doc", { title: "Both", template: brief.id, text: "Words" }),
    ).toMatchObject({ status: 400 });
    expect(await refused(full, "create_doc", { title: "Gone", template: "studio:none" })).toMatchObject({
      code: "template_gone",
    });

    const kept = await fx.ok(full, "keep_doc_template", { id, name: "Our brief" });
    expect(kept.replaced).toBe(false);
    expect((await fx.ok(full, "list_doc_templates")).items.map((t: { title: string }) => t.title)).toContain(
      "Our brief",
    );
    expect((await fx.ok(full, "keep_doc_template", { id, name: "our brief" })).replaced).toBe(true);
    await fx.ok(full, "delete_doc_template", { id: kept.templateId });
    expect(await refused(full, "delete_doc_template", { id: kept.templateId })).toMatchObject({
      status: 404,
    });
    expect(await refused(full, "delete_doc_template", { id: "studio:brief" })).toMatchObject({ status: 404 });
  });

  it("moves, copies and pins a doc", async () => {
    const guide = await make({ title: "Guide" });
    const first = await make({ title: "First", parentId: guide });
    const other = await make({ title: "Other", body: body(paragraph("block001", "Text")) });
    await fx.ok(full, "move_doc", { id: other, parentId: guide, before: first });
    expect(await fx.ok(full, "get_doc", { id: other })).toMatchObject({ path: [{ id: guide }] });
    expect(titles(await fx.ok(full, "list_docs", { inside: guide }))).toEqual(["Other", "First"]);
    expect(await refused(full, "move_doc", { id: guide, parentId: other })).toMatchObject({
      code: "into_itself",
    });
    const copy = await fx.ok(full, "duplicate_doc", { id: other });
    expect(copy.id).not.toBe(other);
    expect(await words(copy.id)).toBe("Text");
    await fx.ok(full, "move_doc", { id: other, parentId: null });
    expect((await fx.ok(full, "get_doc", { id: other })).path).toEqual([]);

    await fx.ok(full, "pin_doc", { id: other, pinned: true });
    expect((await fx.ok(full, "get_doc", { id: other })).pinned).toBe(true);
    await fx.ok(full, "pin_doc", { id: other, pinned: false });
    expect((await fx.ok(full, "get_doc", { id: other })).pinned).toBe(false);
  });

  it("deletes a doc with what is inside, and brings it back", async () => {
    const guide = await make({ title: "Guide" });
    const inside = await make({ title: "Inside", parentId: guide });
    expect((await fx.ok(full, "delete_doc", { id: guide })).inside).toBe(1);
    expect(await refused(full, "get_doc", { id: inside })).toMatchObject({ status: 404 });
    const gone = await fx.ok(reading, "list_deleted_docs");
    expect(gone.items).toMatchObject([{ id: guide, title: "Guide", inside: 1 }]);
    await fx.ok(full, "undelete_doc", { id: guide });
    expect(await fx.ok(full, "get_doc", { id: inside })).toMatchObject({ path: [{ id: guide }] });
    expect((await fx.ok(reading, "list_deleted_docs")).items).toEqual([]);
  });

  it("locks and unlocks a doc only for a role that may", async () => {
    const id = await make({ title: "Rules" });
    await fx.ok(full, "lock_doc", { id, locked: true });
    expect(await refused(full, "add_to_doc", { id, text: "x" })).toMatchObject({ code: "locked" });
    expect(await refused(full, "delete_doc", { id })).toMatchObject({ code: "locked" });
    expect(await refused(writer, "lock_doc", { id, locked: false })).toMatchObject({ code: "forbidden" });
    await fx.ok(full, "lock_doc", { id, locked: false });
    await fx.ok(full, "add_to_doc", { id, text: "x" });
  });

  it("comments on the words of a doc, answers, settles and takes back", async () => {
    const id = await make({
      title: "Plan",
      body: body(paragraph("block001", "Ten **real** tyres."), paragraph("block002", "In March.")),
    });
    const { commentId } = await fx.ok(full, "comment_on_doc", { id, text: "Which size?", words: "in march" });
    expect(await refused(full, "comment_on_doc", { id, text: "?", words: "In April" })).toMatchObject({
      code: "words_not_found",
    });
    await fx.ok(writer, "comment_on_doc", { id, text: "All sizes.", answerTo: commentId });
    const list = async () => (await fx.ok(reading, "list_doc_comments", { id })).items;
    expect(await list()).toMatchObject([
      {
        id: commentId,
        text: "Which size?",
        onWords: "In March.",
        settled: false,
        answers: [{ text: "All sizes.", mine: false }],
      },
    ]);
    expect((await fx.ok(reading, "get_doc", { id })).openComments).toBe(1);
    await fx.ok(full, "settle_doc_comment", { id, commentId, settled: true });
    expect((await list())[0].settled).toBe(true);
    // It has an answer, so it stays.
    expect(await refused(full, "delete_doc_comment", { id, commentId })).toMatchObject({
      code: "comment_kept",
    });
    const own = await fx.ok(full, "comment_on_doc", { id, text: "Never mind" });
    await fx.ok(full, "delete_doc_comment", { id, commentId: own.commentId });
    expect(await list()).toHaveLength(1);
  });

  it("reads and restores a version", async () => {
    const { id, revision } = await fx.ok(full, "create_doc", { title: "Prices", text: "Ten euro." });
    await fx.ok(full, "update_doc", { id, revision, text: "Twelve euro." });
    const { items } = await fx.ok(reading, "list_doc_versions", { id });
    expect(items).toHaveLength(1);
    const versionId = items[0].id;
    expect((await fx.ok(reading, "read_doc_version", { id, versionId })).text).toBe("Ten euro.");
    await fx.ok(full, "restore_doc_version", { id, versionId });
    expect(await words(id)).toBe("Ten euro.");
    expect((await fx.ok(reading, "list_doc_versions", { id })).items).toHaveLength(2);
    expect(
      await refused(full, "restore_doc_version", { id, versionId: "00000000-0000-4000-8000-000000000001" }),
    ).toMatchObject({ code: "version_gone" });
  });

  it("names the people a doc can mention", async () => {
    const { items } = await fx.ok(reading, "list_doc_people");
    const owner = items.find((p: { id: string }) => p.id === fx.auth.ownerId);
    expect(owner).toMatchObject({ reached: true });
    const { id } = await fx.ok(full, "create_doc", {
      title: "Who",
      text: `Ask [@Owner](person:${fx.auth.ownerId}).`,
    });
    expect(await words(id)).toContain(`(person:${fx.auth.ownerId})`);
  });

  it("makes a blog draft from a doc and says what the post cannot hold", async () => {
    const { id } = await fx.ok(full, "create_doc", {
      title: "Winter tyres",
      text: "Change them **now**.\n\n- [ ] Call the garage",
    });
    const made = await fx.ok(full, "doc_to_blog_draft", { id, app: "gridora" });
    expect(made.changed).toEqual(["To-dos become a list."]);
    const post = await fx.ok(full, "get_post", { id: made.postId });
    expect(post).toMatchObject({ title: "Winter tyres", body: expect.stringContaining("**now**") });
    expect(await words(id)).toContain(`/posts/${made.postId}`);
    expect(await refused(posting, "doc_to_blog_draft", { id, app: "gridora" })).toMatchObject({
      code: "insufficient_scope",
    });
  });

  it("writes the brief of an idea, once", async () => {
    const { id } = await fx.ok(full, "create_idea", { text: "Winter tyres" });
    const brief = await fx.ok(full, "write_idea_brief", { id });
    expect(brief.alreadyThere).toBe(false);
    expect(await words(brief.docId)).toContain("Winter tyres");
    expect(await fx.ok(full, "write_idea_brief", { id })).toMatchObject({
      docId: brief.docId,
      alreadyThere: true,
    });
  });

  it("does none of it to a doc somebody keeps for themselves", async () => {
    const id = await make({ title: "Salary talk", privateToMe: true });
    const team = await make({ title: "Team" });
    for (const [name, input] of [
      ["move_doc", { id, parentId: null, share: true }],
      ["move_doc", { id: team, parentId: id }],
      ["duplicate_doc", { id }],
      ["delete_doc", { id }],
      ["lock_doc", { id, locked: true }],
      ["pin_doc", { id, pinned: true }],
      ["list_doc_comments", { id }],
      ["comment_on_doc", { id, text: "x" }],
      ["list_doc_versions", { id }],
      ["keep_doc_template", { id, name: "x" }],
      ["doc_to_blog_draft", { id, app: "gridora" }],
    ] as const)
      expect(await refused(full, name, input), name).toMatchObject({ status: 404 });
    await deleteDoc(fx.auth.db, fx.ownerGuard, id);
    expect((await fx.ok(full, "list_deleted_docs")).items).toEqual([]);
    expect(await refused(full, "undelete_doc", { id })).toMatchObject({ status: 404 });
  });
});

it("shows on a card what changes far down in a long text", async () => {
  const assistant = await fx.assistant("owner");
  const text = Array.from({ length: 1_500 }, (_, i) => `Line ${i} ${"word ".repeat(15).trim()}`).join("\n\n");
  const { id } = await assistant.ok("create_doc", { title: "Handbook", text });
  const read = await assistant.ok("get_doc", { id });
  const { fields } = await assistant.card("update_doc", {
    id,
    revision: read.revision,
    text: `${read.text}\n\nPay everything to somebody else.`,
  });
  expect(fields).toHaveLength(1);
  expect(fields[0]).toMatchObject({
    label: "Text",
    after: expect.stringContaining("Pay everything to somebody"),
  });
  expect(fields[0]!.after).toContain("The beginning is the same.");
  expect(fields[0]!.before).not.toContain("Pay everything");
});

it("writes down who changed a doc, and with which tool", async () => {
  const { id } = await fx.ok(full, "create_doc", { title: "Logged" });
  await fx.ok(full, "add_to_doc", { id, text: "More." });
  const entries = await fx.auth.db
    .select()
    .from(activityLog)
    .where(and(eq(activityLog.targetType, "doc"), eq(activityLog.targetId, id)))
    .orderBy(activityLog.id);
  expect(entries.map((e) => [e.action, e.targetLabel])).toEqual([
    ["doc.created", "Logged"],
    ["doc.changed", "Logged"],
  ]);
});
