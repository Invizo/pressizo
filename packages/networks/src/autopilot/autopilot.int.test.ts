import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, CompleteRequest } from "@studio/core/ai/provider";
import { AiError } from "@studio/core/ai/provider";
import type { AiProviders } from "@studio/core/ai/providers";
import {
  activityLog,
  aiKeys,
  autopilotRules,
  ideas,
  members,
  notifications,
  socialAccounts,
  socialPosts,
  writingSkills,
} from "@studio/core/db/schema";
import { createIdea, updateIdea, type IdeaInput } from "@studio/core/plan/ideas";
import { createSkill } from "@studio/core/plan/skills";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { convertIdeaToSocial } from "../publishing/idea-social";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { listAutopilotRules, saveAutopilotRule, switchAutopilotOff, type RuleInput } from "./rules";
import { dueAutopilotIdeas, endStaleTries, writeIdeaPost, type AutopilotDeps } from "./write";

const ZONE = "Europe/Berlin";
let fx: PublishFixture;
let deps: AutopilotDeps;
let x: string;
let asked: CompleteRequest[];
let answer: (n: number) => string | Promise<string>;

const connectKey = (memberId: string) =>
  fx.auth.db.insert(aiKeys).values({
    memberId,
    provider: "openai",
    credentialEnc: fx.deps.box.encrypt("test-key"),
    model: "mock-model",
    checkedAt: new Date(),
    chosenAt: new Date(),
  });

beforeAll(async () => {
  fx = await createPublishFixture();
  const openai: Partial<AiProvider> = {
    complete: async (request) => {
      asked.push(request);
      return answer(asked.length);
    },
  };
  deps = {
    ...fx.publish,
    timeZone: ZONE,
    ai: { db: fx.auth.db, box: fx.deps.box, providers: { openai } as AiProviders },
  };
  await connectKey(fx.auth.ownerId);
});
afterAll(() => fx.close());
beforeEach(async () => {
  for (const table of [ideas, autopilotRules, writingSkills, socialPosts, socialAccounts, notifications])
    await fx.auth.db.delete(table);
  resetAll();
  fx.auth.clock.now = new Date("2027-01-12T10:00:00.000Z");
  asked = [];
  answer = () => "Count your stock before the sale.";
  x = await fx.connect("x");
});

const rule = (over: Partial<RuleInput> = {}): RuleInput => ({
  appSlug: "gridora",
  allIdeas: true,
  accountIds: [x],
  skillId: null,
  provider: "openai",
  leadDays: 2,
  direct: false,
  ...over,
});
const save = (over: Partial<RuleInput> = {}, session: GuardSession = fx.ownerGuard) =>
  saveAutopilotRule(deps, session, rule(over));
async function idea(over: Partial<IdeaInput> = {}, session: GuardSession = fx.ownerGuard) {
  const made = await createIdea(
    fx.auth.db,
    session,
    { text: "Stock tips", appSlug: "gridora", topics: ["tips"], plannedFor: "2027-01-14", ...over },
    { timeZone: ZONE, now: new Date("2027-01-01T10:00:00.000Z") },
  );
  if (!made.ok) throw new Error(made.code);
  return made.id;
}
const ideaRow = async (id: string) => (await fx.auth.db.select().from(ideas).where(eq(ideas.id, id)))[0]!;
const posts = () => fx.auth.db.select().from(socialPosts);
const notices = () => fx.auth.db.select().from(notifications);

describe("which ideas are due", () => {
  it("those planned within the days before, of an app where Autopilot is on", async () => {
    const near = await idea();
    await idea({ plannedFor: "2027-01-15" });
    await idea({ plannedFor: null });
    await idea({ appSlug: "stackly" });
    await idea({ kind: "blog" });
    expect(await dueAutopilotIdeas(deps)).toEqual([]);
    expect(await save()).toEqual({ ok: true });
    expect(await dueAutopilotIdeas(deps)).toEqual([near]);
  });

  it("an idea for a month from two days before it until its end, and none that has passed", async () => {
    await save();
    const month = await idea({ plannedFor: "2027-01" });
    await idea({ plannedFor: "2027-02" });
    await idea({ plannedFor: "2027-01-11" });
    expect(await dueAutopilotIdeas(deps)).toEqual([month]);
    fx.auth.clock.now = new Date("2027-01-30T10:00:00.000Z");
    expect(await dueAutopilotIdeas(deps)).toHaveLength(2);
    fx.auth.clock.now = new Date("2027-02-02T10:00:00.000Z");
    expect(await dueAutopilotIdeas(deps)).not.toContain(month);
  });

  it("the choice on the idea goes before the rule", async () => {
    await idea({ autopilot: false });
    const chosen = await idea({ autopilot: true });
    const open = await idea();
    await save({ allIdeas: false });
    expect(await dueAutopilotIdeas(deps)).toEqual([chosen]);
    await save({ allIdeas: true });
    expect((await dueAutopilotIdeas(deps)).sort()).toEqual([chosen, open].sort());
  });

  it("ideas without an app have a rule of their own", async () => {
    const free = await idea({ appSlug: null });
    await idea();
    await save({ appSlug: null });
    await save({ appSlug: null, leadDays: 3 });
    expect(await fx.auth.db.select().from(autopilotRules)).toHaveLength(1);
    expect(await dueAutopilotIdeas(deps)).toEqual([free]);
  });

  it("none after Autopilot is switched off", async () => {
    await save();
    await idea();
    expect(await switchAutopilotOff(fx.auth.db, fx.ownerGuard, "gridora")).toEqual({ ok: true });
    expect(await dueAutopilotIdeas(deps)).toEqual([]);
  });
});

describe("writing a post", () => {
  it("waits for approval at the first posting time of the day, also for a member who may skip approval", async () => {
    await save();
    const id = await idea();
    const out = await writeIdeaPost(deps, id);
    expect(out).toEqual({
      done: "written",
      status: "waiting_approval",
      at: new Date("2027-01-14T08:00:00.000Z"),
    });
    const [post] = await posts();
    expect(post).toMatchObject({ mainText: "Count your stock before the sale.", status: "waiting_approval" });
    expect(await ideaRow(id)).toMatchObject({ autopilotState: "written", socialPostId: post!.id });
    expect(asked[0]!.credential).toBe("test-key");
    expect(asked[0]!.messages[0]!.text).toBe("Stock tips\n\nApp: Gridora\nTopics: tips");
    expect(await notices()).toMatchObject([
      { memberId: fx.auth.ownerId, kind: "autopilot.written", link: "/queue" },
    ]);
    expect((await fx.auth.db.select().from(activityLog)).map((a) => a.action)).toContain("autopilot.written");
    expect(await dueAutopilotIdeas(deps)).toEqual([]);
  });

  it("goes into the queue without approval only when the rule says so", async () => {
    await save({ direct: true });
    expect(await writeIdeaPost(deps, await idea())).toMatchObject({ done: "written", status: "queued" });
  });

  it("an idea by a Writer waits for approval even then", async () => {
    await save({ direct: true });
    const writer = await fx.memberWithRole("autopilot-writer@example.com", "writer");
    expect(await writeIdeaPost(deps, await idea({}, writer))).toMatchObject({ status: "waiting_approval" });
    const own = await idea();
    await updateIdea(fx.auth.db, writer, own, { autopilot: true });
    expect(await writeIdeaPost(deps, own)).toMatchObject({ status: "waiting_approval" });
  });

  it("uses the skill of the idea, else the one of the rule", async () => {
    const skill = async (name: string) => {
      const made = await createSkill(fx.auth.db, fx.ownerGuard, {
        name,
        instructions: `As ${name}`,
        kind: "social",
      });
      if (!made.ok) throw new Error(made.code);
      return made.id;
    };
    await save({ skillId: await skill("the rule") });
    await writeIdeaPost(deps, await idea());
    await writeIdeaPost(deps, await idea({ skillId: await skill("the idea") }));
    expect(asked[0]!.instruction).toContain("As the rule");
    expect(asked[1]!.instruction).toContain("As the idea");
  });

  it("asks once more for a shorter text", async () => {
    await save();
    answer = (n) => (n === 1 ? "long ".repeat(80) : "Short now.");
    expect(await writeIdeaPost(deps, await idea())).toMatchObject({ done: "written" });
    expect(asked).toHaveLength(2);
    expect((await posts())[0]!.mainText).toBe("Short now.");
  });

  it("a post that was deleted is written again only when somebody asks for it", async () => {
    await save();
    const id = await idea();
    await writeIdeaPost(deps, id);
    await fx.auth.db.delete(socialPosts);
    await updateIdea(fx.auth.db, fx.ownerGuard, id, { topics: ["new"] });
    expect(await dueAutopilotIdeas(deps)).toEqual([]);
    await updateIdea(fx.auth.db, fx.ownerGuard, id, { autopilot: null });
    expect(await dueAutopilotIdeas(deps)).toEqual([id]);
  });
});

describe("when something is wrong", () => {
  const failedWith = async (id: string, words: RegExp) => {
    const out = await writeIdeaPost(deps, id);
    expect(out).toMatchObject({ done: "failed", reason: expect.stringMatching(words) });
    expect(await ideaRow(id)).toMatchObject({
      autopilotState: "failed",
      autopilotError: expect.stringMatching(words),
    });
    expect(await notices()).toMatchObject([{ kind: "autopilot.failed", memberId: fx.auth.ownerId }]);
    expect(await dueAutopilotIdeas(deps)).toEqual([]);
  };

  it("an AI error leaves no post, and a change to the idea lets it start again", async () => {
    await save();
    const id = await idea();
    answer = () => Promise.reject(new AiError("no_credit", "OpenAI"));
    await failedWith(id, /no credit/);
    expect(await posts()).toEqual([]);
    await updateIdea(fx.auth.db, fx.ownerGuard, id, { autopilot: null });
    expect(await dueAutopilotIdeas(deps)).toEqual([id]);
  });

  it("saving the rule again lets failed ideas start again", async () => {
    await save();
    const id = await idea();
    answer = () => Promise.reject(new AiError("invalid_key", "OpenAI"));
    await failedWith(id, /did not accept the key/);
    await save();
    expect(await dueAutopilotIdeas(deps)).toEqual([id]);
  });

  it("a text that stays too long is not posted", async () => {
    await save();
    answer = () => "long ".repeat(80);
    await failedWith(await idea(), /X allows 280 characters/);
    expect(await posts()).toEqual([]);
  });

  it("an account to reconnect stops it before the AI is asked", async () => {
    await save();
    await fx.auth.db.update(socialAccounts).set({ status: "reconnect_needed" });
    await failedWith(await idea(), /must be reconnected/);
    expect(asked).toEqual([]);
  });

  it("a day without a free posting time stops it before the AI is asked", async () => {
    await save();
    const id = await idea({ plannedFor: "2027-01-12" });
    fx.auth.clock.now = new Date("2027-01-12T22:30:00.000Z");
    await failedWith(id, /No posting time is left/);
    expect(asked).toEqual([]);
  });

  it("a member without a key writes with the one the Owner shared, until it is taken back", async () => {
    const editor = await fx.memberWithRole("autopilot-team@example.com", "editor");
    expect(await save({}, editor)).toMatchObject({ ok: false, code: "not_connected" });
    const share = (shared: boolean) =>
      fx.auth.db.update(aiKeys).set({ shared }).where(eq(aiKeys.memberId, fx.auth.ownerId));
    await share(true);
    try {
      expect(await save({}, editor)).toEqual({ ok: true });
      await writeIdeaPost(deps, await idea());
      expect(asked[0]).toMatchObject({ credential: "test-key", model: "mock-model" });
      await share(false);
      expect(await writeIdeaPost(deps, await idea())).toMatchObject({
        done: "failed",
        reason: expect.stringMatching(/no usable key/),
      });
      expect(asked).toHaveLength(1);
    } finally {
      await share(false);
    }
  });

  it("a suspended member's key is not used", async () => {
    const editor = await fx.memberWithRole("autopilot-gone@example.com", "social_manager");
    await connectKey(editor.memberId);
    expect(await save({}, editor)).toEqual({ ok: true });
    const id = await idea();
    await fx.auth.db.update(members).set({ status: "suspended" }).where(eq(members.id, editor.memberId));
    expect(await writeIdeaPost(deps, id)).toMatchObject({ reason: expect.stringMatching(/cannot sign in/) });
    expect(asked).toEqual([]);
  });

  it("an idea changed while the AI writes is not posted from the old text", async () => {
    await save();
    const id = await idea();
    answer = async () => {
      fx.auth.clock.advance(1000);
      await updateIdea(fx.auth.db, fx.ownerGuard, id, { text: "Something else" });
      return "Old text";
    };
    expect(await writeIdeaPost(deps, id)).toEqual({ done: "skipped" });
    expect(await posts()).toEqual([]);
    expect(await dueAutopilotIdeas(deps)).toEqual([id]);
  });

  it("nothing is posted when Autopilot is switched off while the AI writes", async () => {
    await save();
    answer = async () => {
      await switchAutopilotOff(fx.auth.db, fx.ownerGuard, "gridora");
      return "Too late";
    };
    expect(await writeIdeaPost(deps, await idea())).toEqual({ done: "skipped" });
    expect(await posts()).toEqual([]);
  });

  it("a post somebody makes from the idea meanwhile is left alone", async () => {
    await save();
    const id = await idea();
    answer = async () => {
      await convertIdeaToSocial(fx.publish, fx.ownerGuard, id);
      return "Second post";
    };
    expect(await writeIdeaPost(deps, id)).toEqual({ done: "skipped" });
    expect((await posts()).map((p) => [p.mainText, p.status])).toEqual([["Stock tips", "draft"]]);
  });

  it("two workers write one post", async () => {
    await save();
    const id = await idea();
    const both = await Promise.all([writeIdeaPost(deps, id), writeIdeaPost(deps, id)]);
    expect(both.map((o) => o.done).sort()).toEqual(["skipped", "written"]);
    expect(await posts()).toHaveLength(1);
  });

  it("a try a stopped worker left behind ends after 15 minutes", async () => {
    await save();
    const id = await idea();
    await fx.auth.db
      .update(ideas)
      .set({ autopilotState: "writing", autopilotAt: fx.auth.clock.now })
      .where(eq(ideas.id, id));
    fx.auth.clock.advance(14 * 60_000);
    expect(await endStaleTries(deps)).toBe(0);
    fx.auth.clock.advance(2 * 60_000);
    expect(await endStaleTries(deps)).toBe(1);
    expect(await ideaRow(id)).toMatchObject({ autopilotState: "failed" });
    expect(await notices()).toHaveLength(1);
  });
});

describe("the settings", () => {
  it("refuse what Autopilot cannot do", async () => {
    const instagram = await fx.connect("instagram");
    expect(await save({ accountIds: [] })).toMatchObject({ code: "accounts_needed" });
    expect(await save({ accountIds: [instagram] })).toMatchObject({ code: "needs_media" });
    expect(await save({ leadDays: 0 })).toMatchObject({ code: "lead_days" });
    expect(await save({ appSlug: "nothing-here" })).toMatchObject({ code: "app_not_found" });
    expect(await save({ provider: "anthropic" })).toMatchObject({ code: "not_connected" });
    expect(await fx.auth.db.select().from(autopilotRules)).toEqual([]);
  });

  it("a Writer cannot let it publish without approval", async () => {
    const writer = await fx.memberWithRole("autopilot-writer2@example.com", "writer");
    await connectKey(writer.memberId);
    expect(await save({ direct: true }, writer)).toMatchObject({ status: 403, code: "direct_forbidden" });
    expect(await save({}, writer)).toEqual({ ok: true });
  });

  it("a member of another app neither sees nor changes them", async () => {
    await save();
    const other = fx.guardFor(fx.auth.ownerId, "owner@example.com", ["stackly"]);
    expect(await listAutopilotRules(fx.auth.db, other)).toEqual([]);
    expect(await save({}, other)).toMatchObject({ status: 404 });
    expect(await switchAutopilotOff(fx.auth.db, other, "gridora")).toMatchObject({ status: 404 });
    expect(await listAutopilotRules(fx.auth.db, fx.ownerGuard)).toHaveLength(1);
  });

  it("a rule for ideas without an app stays with those who work on its accounts", async () => {
    await save({ appSlug: null });
    const other = fx.guardFor(fx.auth.ownerId, "owner@example.com", ["stackly"]);
    const theirs = await fx.connect("linkedin", ["stackly"]);
    expect(await save({ appSlug: null, accountIds: [theirs] }, other)).toMatchObject({
      code: "other_accounts",
    });
  });
});
vi.setConfig({ testTimeout: 30_000 });
