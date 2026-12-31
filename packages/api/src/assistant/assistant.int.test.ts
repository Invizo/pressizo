import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectAi, type AiDeps } from "@studio/core/ai/connection";
import type { AiProviderId } from "@studio/core/ai/catalogue";
import { createAiProviders } from "@studio/core/ai/providers";
import { addMessages, cleanUpChats } from "@studio/core/assistant/store";
import type { AnswerLine, ChangeView, ChatView, StoredMessage } from "@studio/core/assistant/types";
import { createSecretBox } from "@studio/core/crypto/secrets";
import {
  activityLog,
  aiKeys,
  apps,
  assistantChanges,
  assistantChats,
  members,
  posts,
  rateLimitCounters,
  roles,
} from "@studio/core/db/schema";
import { listComments } from "@studio/core/docs/comments";
import { createDoc, getDoc } from "@studio/core/docs/docs";
import { markdownToDoc } from "@studio/core/docs/markdown";
import { uploadMedia } from "@studio/core/media/service";
import { jpegWithGps } from "@studio/core/media/testing";
import { enterRequest } from "@studio/core/logging/context";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { createStudioFixture, type BuiltInRole, type StudioFixture } from "../testing/fixture";
import {
  handleChat,
  handleChats,
  handleDecision,
  handleDelete,
  handleMentions,
  handleMessage,
  handleRename,
} from "./http";

let fx: StudioFixture;
let mock: Awaited<ReturnType<typeof startMockServer>>;
let ai: AiDeps;
let owner: GuardSession;
let writer: GuardSession;
const app = "gridora";
const MODEL = "mock-model";

async function sessionOf(memberId: string): Promise<GuardSession> {
  const [row] = await fx.auth.db
    .select()
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.id, memberId));
  const { members: m, roles: r } = row!;
  return {
    member: { id: m.id, email: m.email, name: m.name, appScope: m.appScope },
    role: { id: r.id, key: r.builtInKey, name: r.name, permissions: r.permissions },
    preview: null,
  };
}
async function person(role: BuiltInRole, key = "sk-mock-ok", provider: AiProviderId = "openai") {
  const { memberId } = await fx.token({ role });
  await connect(memberId, key, provider);
  return sessionOf(memberId);
}
const connect = (memberId: string, key: string, provider: AiProviderId = "openai") =>
  connectAi(ai, { memberId, email: "x@example.com", name: "", ip: null }, provider, key);

const post = (path: string, body: unknown, signal?: AbortSignal) =>
  new Request(`http://studio.test/api/assistant/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
const as = (session: GuardSession) => ({ session, ip: null });
const deps = () => ({ studio: fx.studio, ai });

type Told = { status: number; lines: AnswerLine[]; chat: string; text: string; error?: string };
async function tell(who: GuardSession, body: Record<string, unknown>): Promise<Told> {
  enterRequest("test-request-0001");
  const res = await handleMessage(
    deps(),
    as(who),
    post("messages", { provider: "openai", model: MODEL, ...body }),
  );
  const raw = await res.text();
  if (res.status !== 200)
    return { status: res.status, lines: [], chat: "", text: "", error: JSON.parse(raw).error };
  const lines = raw
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as AnswerLine);
  return {
    status: 200,
    lines,
    chat: lines.flatMap((l) => ("chat" in l ? [l.chat.id] : []))[0]!,
    text: lines.flatMap((l) => ("text" in l ? [l.text] : [])).join(""),
  };
}
const changesIn = (told: Told): ChangeView[] => told.lines.flatMap((l) => ("changes" in l ? l.changes : []));
async function decideAs(who: GuardSession, chat: string, ids: string[], decision: "apply" | "discard") {
  enterRequest("test-request-0002");
  const res = await handleDecision(deps(), as(who), post("changes", { chat, ids, decision }));
  return { status: res.status, body: (await res.json()) as { changes: ChangeView[]; next: string } };
}
const view = async (who: GuardSession, chat: string) => {
  const res = await handleChat(deps(), as(who), chat);
  return { status: res.status, body: (await res.json()) as ChatView };
};
const use = (name: string, input: unknown = {}) => `use ${name} ${JSON.stringify(input)}`;
const allPosts = () => fx.auth.db.select().from(posts);

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  fx = await createStudioFixture();
  ai = {
    db: fx.auth.db,
    box: createSecretBox({ current: 1, keys: { 1: Buffer.alloc(32, 5) } }),
    providers: createAiProviders(mockAiUrls(mock.url)),
    envModel: undefined,
  };
  await connect(fx.auth.ownerId, "sk-mock-ok");
  owner = await sessionOf(fx.auth.ownerId);
  writer = await person("writer");
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
});
afterAll(async () => {
  await mock.close();
  await fx.close();
});
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(rateLimitCounters);
});

describe("a message to the assistant", () => {
  it("starts a chat, reads what it needs at once and answers", async () => {
    const told = await tell(owner, { text: `What is there?\n${use("studio_info")}`, page: "/posts" });
    expect(told.status).toBe(200);
    expect(told.lines[0]).toMatchObject({ chat: { title: expect.stringContaining("What is there?") } });
    expect(told.lines).toContainEqual({ step: "Who am I and what may I do" });
    expect(told.text).toContain("The Studio said:");
    expect(told.lines.at(-1)).toEqual({ done: "write" });
    const { body } = await view(owner, told.chat);
    expect(body.entries.map((e) => e.kind)).toEqual(["user", "assistant", "steps", "assistant"]);
    expect(body).toMatchObject({ busy: false, next: "write" });
  });

  it("tells the model the time and the page, and never the member's key or another chat", async () => {
    const first = await tell(owner, { text: "The secret word is pelican" });
    resetAll();
    await tell(owner, { text: "Hello", page: "/posts?status=hidden" });
    const sent = JSON.stringify(listRequests({ service: "openai" }).map((r) => r.body));
    expect(sent).toContain("The person is on the page /posts?status=hidden.");
    expect(sent).not.toContain("pelican");
    expect(sent).not.toContain("sk-mock-ok");
    resetAll();
    await tell(owner, { text: "And now?", chat: first.chat });
    expect(JSON.stringify(listRequests({ service: "openai" }).map((r) => r.body))).toContain("pelican");
  });

  it("takes attached files: the model sees a picture and reads a text", async () => {
    const up = await uploadMedia(
      fx.studio.media(),
      { memberId: owner.member.id, email: owner.member.email, name: owner.member.name, ip: null },
      { app: null, fileName: "van.jpg", bytes: await jpegWithGps(3000, 1500) },
    );
    if (!up.ok) throw new Error(up.message);
    const files = [{ id: up.media.id }, { name: "notes.md", text: "The van is new." }];
    const told = await tell(owner, { files });
    expect(told.status).toBe(200);
    const asked = () =>
      listRequests({ service: "openai" })
        .filter((r) => r.path === "/v1/responses")
        .map((r) => JSON.stringify((r.body as { input: unknown }).input));
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toContain(`with the file ID ${up.media.id}.`);
    expect(asked()[0]).toContain("The van is new.");
    expect(asked()[0]).toContain("data:image/jpeg;base64,");
    expect(asked()[0]).not.toContain("You cannot see");

    const { body } = await view(owner, told.chat);
    expect(body.title).toBe(up.media.fileName);
    expect(body.entries[0]).toEqual({
      kind: "user",
      text: "",
      files: [
        { kind: "image", id: up.media.id, name: up.media.fileName },
        { kind: "text", name: "notes.md" },
      ],
    });

    // A model that refuses pictures is asked again without them, and told so.
    resetAll();
    const blind = await tell(owner, { text: "And this?", files, model: "blind-model" });
    expect(blind.text).toContain("Suggestion: And this?");
    expect(asked()).toHaveLength(2);
    expect(asked()[1]).not.toContain("base64");
    expect(asked()[1]).toContain("You cannot see this image.");
  });

  it("refuses files that are gone or too long, and stores nothing", async () => {
    const before = (await fx.auth.db.select().from(assistantChats)).length;
    const gone = { files: [{ id: "00000000-0000-4000-8000-000000000001" }] };
    expect(await tell(owner, { text: "Look", ...gone })).toMatchObject({ status: 422, error: "file_gone" });
    const long = { name: "a.txt", text: "a".repeat(40_000) };
    expect((await tell(owner, { text: "Read", files: [long, long] })).status).toBe(422);
    expect(await fx.auth.db.select().from(assistantChats)).toHaveLength(before);
  });

  it("offers only the tools of the member's role", async () => {
    await tell(writer, { text: "Hello" });
    const [call] = listRequests({ service: "openai" }).filter((r) => r.path === "/v1/responses");
    const names = (call!.body as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).toContain("create_post");
    expect(names).not.toContain("show_post");
    expect(names).not.toContain("upload_image");
    const told = await tell(writer, { text: use("show_post", { id: "x", revision: "x" }) });
    expect(changesIn(told)).toEqual([]);
    expect(told.text).toContain("There is no such tool");
  });

  it("refuses a request without a key, a broken one, and one for somebody else's chat", async () => {
    const mine = await tell(owner, { text: "Mine" });
    expect((await tell(writer, { text: "Let me see", chat: mine.chat })).status).toBe(404);
    expect((await tell(owner, { text: "x", provider: "deepseek", model: "deepseek-mock-flash" })).error).toBe(
      "not_connected",
    );
    expect((await tell(owner, { text: "x", page: "https://evil.example" })).status).toBe(422);
    expect((await tell(owner, {})).status).toBe(422);
    expect((await tell(owner, { chat: mine.chat })).error).toBe("write");
  });

  it("says in the Studio's words why the provider did not answer, and can go on afterwards", async () => {
    const poor = await person("editor", "sk-mock-ok");
    await fx.auth.db.delete(aiKeys).where(eq(aiKeys.memberId, poor.member.id));
    await connect(poor.member.id, "sk-mock-nocredit");
    const told = await tell(poor, { text: "Hello" });
    expect(told.lines.at(-1)).toMatchObject({ error: "no_credit" });
    expect((await view(poor, told.chat)).body).toMatchObject({ next: "go_on", busy: false });
    await connect(poor.member.id, "sk-mock-ok");
    const again = await tell(poor, { chat: told.chat });
    expect(again.text).toBe("Suggestion: Hello");
    expect((await view(poor, told.chat)).body.entries).toHaveLength(2);
  });

  it("takes one answer at a time in a chat", async () => {
    const told = await tell(owner, { text: "Hello" });
    await fx.auth.db
      .update(assistantChats)
      .set({ busyUntil: new Date(fx.auth.clock.now.getTime() + 30_000) })
      .where(eq(assistantChats.id, told.chat));
    expect((await tell(owner, { text: "Again", chat: told.chat })).error).toBe("busy");
    await fx.auth.db
      .update(assistantChats)
      .set({ busyUntil: new Date(fx.auth.clock.now.getTime() - 1) })
      .where(eq(assistantChats.id, told.chat));
    expect((await tell(owner, { text: "Again", chat: told.chat })).status).toBe(200);
  });

  it("goes on in a chat that has read a lot, and sends the model only what fits", async () => {
    const told = await tell(owner, { text: "Read them all" });
    const by = { provider: "openai", model: MODEL } as const;
    const read = Array.from({ length: 12 }, (_, i): StoredMessage[] => {
      const call = { id: `call-${i}`, name: "get_post", input: "{}" };
      const raw = [{ type: "function_call", call_id: call.id, name: call.name, arguments: call.input }];
      return [
        { role: "assistant", text: "", calls: [call], raw, ...by },
        { role: "results", results: [{ ...call, text: "x".repeat(50_000), failed: false }] },
      ];
    }).flat();
    await addMessages(fx.auth.db, told.chat, read, fx.auth.clock.now);
    resetAll();
    // As "Try again" does it, then with a new message.
    expect((await tell(owner, { chat: told.chat })).status).toBe(200);
    const next = await tell(owner, { text: "And now?", chat: told.chat });
    expect(next.text).toBe("Suggestion: And now?");
    const asked = listRequests({ service: "openai" }).filter((r) => r.path === "/v1/responses");
    expect(asked).toHaveLength(2);
    for (const { body } of asked)
      expect(JSON.stringify((body as { input: unknown }).input).length).toBeLessThan(220_000);
    expect(JSON.stringify(asked[1]!.body)).toContain("Read them all");
  });

  it("keeps a chat usable when the member picks another provider in the middle", async () => {
    const told = await tell(owner, { text: use("studio_info") });
    await connect(fx.auth.ownerId, "sk-mock-ok", "deepseek");
    const next = await tell(owner, {
      text: `More\n${use("list_posts")}`,
      chat: told.chat,
      provider: "deepseek",
      model: "deepseek-mock-flash",
    });
    expect(next.lines.at(-1)).toEqual({ done: "write" });
    const back = await tell(owner, { text: "And back", chat: told.chat });
    expect(back.text).toBe("Suggestion: And back");
  });
});

describe("a change", () => {
  const draft = { title: "Ten ideas", body: "## One\n\nText", description: "Short", tags: ["a", "b"] };

  it("waits on a card and is made only after the member applied it", async () => {
    const before = (await allPosts()).length;
    const told = await tell(owner, { text: `Write a post\n${use("create_post", { app, ...draft })}` });
    expect(told.lines.at(-1)).toEqual({ done: "decide" });
    const [change] = changesIn(told);
    expect(change).toMatchObject({
      title: "Create a blog post",
      status: "waiting",
      item: null,
      public: false,
    });
    expect(change!.fields).toEqual(
      expect.arrayContaining([
        { label: "Title", before: null, after: "Ten ideas" },
        { label: "Text", before: null, after: "## One\n\nText" },
        { label: "Tags", before: null, after: "a, b" },
      ]),
    );
    expect(await allPosts()).toHaveLength(before);

    const { body } = await decideAs(owner, told.chat, [change!.id], "apply");
    expect(body).toMatchObject({ next: "go_on", changes: [{ status: "done" }] });
    expect(body.changes[0]!.link).toMatch(/^\/posts\/[0-9a-f-]{36}$/);
    expect(await allPosts()).toHaveLength(before + 1);
    const [made] = await fx.auth.db.select().from(posts).where(eq(posts.title, "Ten ideas"));
    expect(made).toMatchObject({ status: "hidden", draftBody: draft.body });
    const [entry] = await fx.auth.db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.action, "post.created"), eq(activityLog.targetId, made!.id)));
    expect(entry).toMatchObject({ memberId: fx.auth.ownerId, details: { via: { kind: "assistant" } } });

    // The assistant hears what came of it and goes on.
    const on = await tell(owner, { chat: told.chat });
    expect(on.text).toContain("Created as a hidden draft.");
    expect(on.lines.at(-1)).toEqual({ done: "write" });
  });

  it("is made once, however often it is applied", async () => {
    const told = await tell(owner, { text: use("create_post", { app, title: "Only once" }) });
    const ids = changesIn(told).map((c) => c.id);
    await Promise.all([1, 2, 3].map(() => decideAs(owner, told.chat, ids, "apply")));
    expect(await fx.auth.db.select().from(posts).where(eq(posts.title, "Only once"))).toHaveLength(1);
  });

  it("is not made when it is discarded, and cannot be applied later", async () => {
    const told = await tell(owner, { text: use("create_post", { app, title: "Never" }) });
    const ids = changesIn(told).map((c) => c.id);
    expect((await decideAs(owner, told.chat, ids, "discard")).body.changes[0]!.status).toBe("discarded");
    expect((await decideAs(owner, told.chat, ids, "apply")).body.changes[0]!.status).toBe("discarded");
    expect(await fx.auth.db.select().from(posts).where(eq(posts.title, "Never"))).toHaveLength(0);
    expect((await tell(owner, { chat: told.chat })).text).toContain("did not want this change");
  });

  it("is passed over when the member writes something else", async () => {
    const told = await tell(owner, { text: use("create_post", { app, title: "Passed over" }) });
    expect((await tell(owner, { chat: told.chat })).error).toBe("decide");
    const next = await tell(owner, { chat: told.chat, text: "Something else" });
    expect(next.lines.at(-1)).toEqual({ done: "write" });
    const changes = await fx.auth.db
      .select()
      .from(assistantChanges)
      .where(eq(assistantChanges.chatId, told.chat));
    expect(changes.map((c) => c.status)).toEqual(["discarded"]);
  });

  it("belongs to the member who asked: nobody else can see or apply it", async () => {
    const told = await tell(writer, { text: use("create_post", { app, title: "The writer's" }) });
    const ids = changesIn(told).map((c) => c.id);
    expect((await decideAs(owner, told.chat, ids, "apply")).status).toBe(404);
    expect((await view(owner, told.chat)).status).toBe(404);
    expect(await fx.auth.db.select().from(posts).where(eq(posts.title, "The writer's"))).toHaveLength(0);
    // An ID of another chat does nothing in this one.
    const mine = await tell(owner, { text: "Hello" });
    expect((await decideAs(owner, mine.chat, ids, "apply")).body.changes).toEqual([]);
    expect(await fx.auth.db.select().from(posts).where(eq(posts.title, "The writer's"))).toHaveLength(0);
  });

  it("asks for the permission again when it is applied", async () => {
    const told = await tell(writer, { text: use("create_post", { app, title: "Too late" }) });
    const ids = changesIn(told).map((c) => c.id);
    const demoted = {
      ...writer,
      role: { ...writer.role, permissions: writer.role.permissions.filter((p) => p !== "blog.write") },
    };
    const { body } = await decideAs(demoted, told.chat, ids, "apply");
    expect(body.changes[0]).toMatchObject({ status: "failed" });
    expect(await fx.auth.db.select().from(posts).where(eq(posts.title, "Too late"))).toHaveLength(0);
  });

  it("shows the old value beside the new one, and says no to a revision that is not the present one", async () => {
    const { token } = await fx.token();
    const made = await fx.ok(token, "create_post", { app, title: "Old title", description: "Same" });
    const stale = await tell(owner, {
      text: use("update_post_draft", { id: made.id, revision: "0000000000000000", title: "New title" }),
    });
    expect(changesIn(stale)).toEqual([]);
    expect(stale.text).toContain("conflict");
    const told = await tell(owner, {
      text: `${use("get_post", { id: made.id })}\nthen\nuse update_post_draft {"id":"$id","revision":"$revision","title":"New title","description":"Same"}`,
    });
    expect(changesIn(told)).toMatchObject([
      {
        title: "Change a blog post's draft",
        item: "Old title",
        link: `/posts/${made.id}`,
        fields: [{ label: "Title", before: "Old title", after: "New title" }],
      },
    ]);
    // Somebody changes the post while the card is open: nothing of theirs is overwritten.
    fx.auth.clock.now = new Date(fx.auth.clock.now.getTime() + 1000);
    await fx.ok(token, "update_post_draft", {
      id: made.id,
      revision: (await fx.ok(token, "get_post", { id: made.id })).revision,
      title: "Theirs",
    });
    const { body } = await decideAs(owner, told.chat, [changesIn(told)[0]!.id], "apply");
    expect(body.changes[0]).toMatchObject({ status: "failed" });
    expect((await fx.ok(token, "get_post", { id: made.id })).title).toBe("Theirs");
  });

  it("puts several changes on one card and makes them in order", async () => {
    const told = await tell(owner, {
      text: [1, 2, 3].map((n) => use("create_idea", { text: `Idea ${n}` })).join("\n"),
    });
    const changes = changesIn(told);
    expect(changes.map((c) => c.title)).toEqual(["Save an idea", "Save an idea", "Save an idea"]);
    const one = await decideAs(owner, told.chat, [changes[1]!.id], "apply");
    expect(one.body.next).toBe("decide");
    const rest = await decideAs(owner, told.chat, [changes[0]!.id, changes[2]!.id], "apply");
    expect(rest.body.next).toBe("go_on");
    const { body } = await view(owner, told.chat);
    expect(body.entries.at(-1)).toMatchObject({
      kind: "changes",
      changes: [{ status: "done" }, { status: "done" }, { status: "done" }],
    });
  });

  it("does not reach the member when the input is wrong or the item is not there", async () => {
    const wrong = await tell(owner, { text: use("create_post", { title: "" }) });
    expect(changesIn(wrong)).toEqual([]);
    expect(wrong.text).toContain("invalid_input");
    const gone = await tell(owner, {
      text: use("delete_idea", { id: "00000000-0000-4000-8000-000000000000" }),
    });
    expect(changesIn(gone)).toEqual([]);
    expect(gone.text).toContain("not_found");
  });

  it("marks what the public can see and what is hard to get back", async () => {
    const { token } = await fx.token();
    const made = await fx.ok(token, "create_post", { app, title: "To delete" });
    const told = await tell(owner, { text: use("delete_post", { id: made.id, revision: made.revision }) });
    expect(changesIn(told)[0]).toMatchObject({ item: "To delete", public: true, destructive: true });
  });
});

describe("the list of chats", () => {
  it("finds, renames and deletes only the member's own chats, and forgets them after three months", async () => {
    const who = await person("editor");
    const one = await tell(who, { text: "Plan the autumn campaign" });
    await tell(who, { text: "Something else" });
    const list = async (q = "") => {
      const res = await handleChats(
        deps(),
        as(who),
        new Request(`http://studio.test/api/assistant/chats?q=${encodeURIComponent(q)}`),
      );
      return ((await res.json()) as { chats: { id: string; title: string }[] }).chats;
    };
    expect(await list()).toHaveLength(2);
    expect((await list("AUTUMN")).map((c) => c.id)).toEqual([one.chat]);
    expect(await list("%")).toHaveLength(0);
    const rename = (session: GuardSession, title: string) =>
      handleRename(deps(), as(session), post("chats/x", { title }), one.chat);
    expect((await rename(owner, "Stolen")).status).toBe(404);
    expect((await rename(who, " ")).status).toBe(422);
    expect((await rename(who, "Autumn")).status).toBe(200);
    expect((await list("autumn"))[0]!.title).toBe("Autumn");
    expect((await handleDelete(deps(), as(owner), one.chat)).status).toBe(404);
    expect((await handleDelete(deps(), as(who), one.chat)).status).toBe(200);
    expect(await list()).toHaveLength(1);
    const later = new Date(fx.auth.clock.now.getTime() + 91 * 86_400_000);
    expect(await cleanUpChats(fx.auth.db, later)).toBeGreaterThan(0);
    expect(await list()).toHaveLength(0);
  });

  it("offers posts to mention", async () => {
    const { token } = await fx.token();
    const made = await fx.ok(token, "create_post", { app, title: "Winter tyres" });
    const res = await handleMentions(
      deps(),
      as(owner),
      new Request("http://studio.test/api/assistant/mentions?q=winter"),
    );
    expect(await res.json()).toEqual({
      items: [{ kind: "blog", title: "Winter tyres", path: `/posts/${made.id}` }],
    });
    const told = await tell(owner, {
      text: "Read @Winter tyres",
      mentions: [{ title: "Winter tyres", path: `/posts/${made.id}` }],
    });
    expect(told.status).toBe(200);
    const sent = JSON.stringify(listRequests({ service: "openai" }).at(-1)!.body);
    expect(sent).toContain(`is /posts/${made.id}.`);
  });

  describe("with docs", () => {
    const make = async (title: string, text: string, privateToMe = false) => {
      const made = await createDoc(fx.auth.db, owner, { title, body: markdownToDoc(text), privateToMe });
      if (!made.ok) throw new Error(made.message);
      return made.id;
    };
    const mentions = async (q: string) => {
      const res = await handleMentions(
        deps(),
        as(owner),
        new Request(`http://studio.test/api/assistant/mentions?q=${encodeURIComponent(q)}`),
      );
      return ((await res.json()) as { items: { path: string }[] }).items;
    };

    it("reads a brief the person points at", async () => {
      const id = await make("Autumn brief", "Write for **landlords**.");
      expect(await mentions("autumn brief")).toEqual([
        { kind: "doc", title: "Autumn brief", path: `/docs/${id}` },
      ]);
      await tell(owner, {
        text: `Write a post from @Autumn brief\n${use("get_doc", { id })}`,
        mentions: [{ title: "Autumn brief", path: `/docs/${id}` }],
      });
      const sent = JSON.stringify(listRequests({ service: "openai" }).at(-1)!.body);
      expect(sent).toContain(`is /docs/${id}.`);
      expect(sent).toContain("landlords");
    });

    const lastSent = () => JSON.stringify(listRequests({ service: "openai" }).at(-1)!.body);
    const card = async (who: GuardSession, name: string, input: unknown) => {
      const told = await tell(who, { text: use(name, input) });
      const [change] = changesIn(told);
      if (!change) throw new Error(`${name} made no card: ${lastSent().slice(-600)}`);
      return { ...change, chat: told.chat };
    };
    const applied = async (who: GuardSession, change: ChangeView & { chat: string }) => {
      const [done] = (await decideAs(who, change.chat, [change.id], "apply")).body.changes;
      expect(done, done?.message ?? "").toMatchObject({ status: "done" });
      return done!;
    };

    it("reaches a doc the person keeps for themselves, and nobody else's assistant does", async () => {
      const id = await make("Salary talk", "Secret number", true);
      expect(await mentions("salary")).toHaveLength(1);
      await tell(owner, { text: use("get_doc", { id }), page: `/docs/${id}` });
      expect(lastSent()).toContain("Secret number");

      await tell(writer, { text: use("get_doc", { id }) });
      await tell(writer, { text: use("list_docs", { search: "secret" }) });
      expect(lastSent()).not.toContain("Salary talk");
      expect(lastSent()).not.toContain("Secret number");
      const told = await tell(writer, { text: use("add_to_doc", { id, text: "More" }) });
      expect(changesIn(told)).toEqual([]);
    });

    it("writes a doc only for the person, and gives it to the team when they apply that", async () => {
      const wrote = await applied(
        owner,
        await card(owner, "create_private_doc", { title: "My notes", text: "Mine." }),
      );
      const id = wrote.link!.split("/").pop()!;
      expect(await getDoc(fx.auth.db, owner, id)).toMatchObject({ privateToMe: true });
      expect(await getDoc(fx.auth.db, writer, id)).toBeNull();
      const inside = await createDoc(fx.auth.db, owner, { title: "Numbers", parentId: id });
      if (!inside.ok) throw new Error(inside.message);
      const share = await card(owner, "share_doc_with_team", { id });
      expect(share).toMatchObject({
        item: "My notes",
        title: "Share a doc with the team",
        fields: [
          { label: "Who sees it", before: "Only you", after: "Everybody who works with docs" },
          { label: "Docs inside it", before: null, after: "1, shared with it" },
        ],
      });
      // Other ways to the team say it too, and ask the model to mean it.
      const team = await make("Team", "x");
      for (const [name, input] of [
        ["move_doc", { id, parentId: team }],
        ["keep_doc_template", { id, name: "Notes" }],
      ] as const) {
        await expect(card(owner, name, input), name).rejects.toThrow("made no card");
        expect(lastSent(), name).toContain("Send share: true.");
        expect((await card(owner, name, { ...input, share: true })).fields, name).toContainEqual(
          expect.objectContaining({ after: "Everybody who works with docs" }),
        );
      }
      await applied(owner, share);
      expect(await getDoc(fx.auth.db, writer, id)).toMatchObject({ privateToMe: false });
    });

    it("says in words what each change to a doc is", async () => {
      const guide = await make("Guide", "One.");
      const inside = await createDoc(fx.auth.db, owner, { title: "Inside", parentId: guide });
      if (!inside.ok) throw new Error(inside.message);
      const top = await make("Checklist", "Two.");

      const move = await card(owner, "move_doc", { id: top, parentId: guide, before: inside.id });
      expect(move).toMatchObject({
        item: "Checklist",
        link: `/docs/${top}`,
        fields: [
          { label: "Inside", before: "The top of Docs", after: "Guide" },
          { label: "In front of", before: null, after: "Inside" },
        ],
      });
      await applied(owner, move);
      expect((await card(owner, "move_doc", { id: top, parentId: null })).fields).toEqual([
        { label: "Inside", before: "Guide", after: "The top of Docs" },
      ]);
      expect((await card(owner, "lock_doc", { id: top, locked: true })).fields).toEqual([
        { label: "Locked", before: "No", after: "Yes" },
      ]);

      const comment = await card(owner, "comment_on_doc", { id: guide, text: "Sure?", words: "One" });
      expect(comment.fields).toEqual([
        { label: "Text", before: null, after: "Sure?" },
        { label: "On the words", before: null, after: "One" },
      ]);
      await applied(owner, comment);
      const commentId = (await listComments(fx.auth.db, owner, guide))![0]!.id;
      const settle = await card(owner, "settle_doc_comment", { id: guide, commentId, settled: true });
      expect(settle).toMatchObject({
        item: '"Sure?" in Guide',
        fields: [{ label: "Settled", before: "No", after: "Yes" }],
      });

      const remove = await card(owner, "delete_doc", { id: guide });
      expect(remove).toMatchObject({
        item: "Guide",
        destructive: true,
        fields: [{ label: "Docs inside it", before: null, after: "2, deleted with it" }],
      });
      expect(await applied(owner, remove)).toMatchObject({ link: null });
      const back = await card(owner, "undelete_doc", { id: guide });
      expect(back).toMatchObject({ item: "Guide", link: null });
      expect(await applied(owner, back)).toMatchObject({ link: `/docs/${guide}` });
    });

    it("finds a tool that is not one of its own, and uses it", async () => {
      const id = await make("Price list", "Ten euro.");
      const looked = await tell(owner, { text: use("more_tools", { area: "docs" }) });
      expect(looked.lines).toContainEqual({ step: "See what else can be done" });
      expect(lastSent()).toContain("pin_doc");
      const told = await tell(owner, {
        chat: looked.chat,
        text: use("use_tool", { tool: "pin_doc", input: { id, pinned: true } }),
      });
      const [change] = changesIn(told);
      expect(change).toMatchObject({ title: "Pin a doc", item: "Price list" });
      await decideAs(owner, told.chat, [change!.id], "apply");
      expect(await getDoc(fx.auth.db, owner, id)).toMatchObject({ pinned: true });
      expect((await view(owner, told.chat)).body.entries).toContainEqual({
        kind: "steps",
        steps: ["See what else can be done"],
      });
      expect((await tell(owner, { text: use("more_tools", { area: "nothing" }) })).text).toContain(
        "There is no such area",
      );
    });

    it("shows both texts before a version comes back", async () => {
      const id = await make("Prices", "Ten euro.");
      const { token } = await fx.token({ scopes: ["read", "write", "docs"] });
      const { revision } = await fx.ok(token, "get_doc", { id });
      await fx.ok(token, "update_doc", { id, revision, text: "Twelve euro." });
      const { items } = await fx.ok(token, "list_doc_versions", { id });
      const change = await card(owner, "restore_doc_version", { id, versionId: items[0].id });
      expect(change).toMatchObject({
        item: "Prices",
        fields: [{ label: "Text", before: "Twelve euro.", after: "Ten euro." }],
      });
    });

    it("shows what would be added or changed, and does it when the person applies it", async () => {
      const id = await make("Checklist", "One.");
      const adding = await tell(owner, { text: use("add_to_doc", { id, text: "Two." }) });
      const [add] = changesIn(adding);
      expect(add).toMatchObject({
        item: "Checklist",
        link: `/docs/${id}`,
        public: false,
        fields: [{ label: "Text", before: null, after: "Two." }],
      });
      expect((await getDoc(fx.auth.db, owner, id))!.body.content).toHaveLength(1);
      expect((await decideAs(owner, adding.chat, [add!.id], "apply")).body.changes[0]!.status).toBe("done");
      expect((await getDoc(fx.auth.db, owner, id))!.body.content).toHaveLength(2);

      const { token } = await fx.token({ scopes: ["read", "docs"] });
      const { revision } = await fx.ok(token, "get_doc", { id });
      const told = await tell(owner, { text: use("update_doc", { id, revision, text: "One." }) });
      expect(changesIn(told)[0]).toMatchObject({
        item: "Checklist",
        fields: [{ label: "Text", before: "One.\n\nTwo.", after: "One." }],
      });
    });
  });
});
