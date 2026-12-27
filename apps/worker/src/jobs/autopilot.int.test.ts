import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AiProviders } from "@studio/core/ai/providers";
import { aiKeys, ideas, socialPosts } from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import { saveAutopilotRule } from "@studio/networks/autopilot/rules";
import { createPublishFixture, type PublishFixture } from "@studio/networks/publishing/testing";
import { AUTOPILOT_WRITE, autopilotJobs } from "./autopilot";
import { allJobs, createBoss, registerJobs } from "./index";
import type { JobContext } from "./types";

let fx: PublishFixture;
let boss: PgBoss;
beforeAll(async () => {
  fx = await createPublishFixture();
  boss = createBoss(fx.auth.temp.url);
  await boss.start();
});
afterAll(async () => {
  await boss.stop({ graceful: false, timeout: 5000 });
  await fx.close();
});

it("the worker writes the ideas that are due, one after the other, with nobody signed in", async () => {
  fx.auth.clock.now = new Date("2027-01-12T10:00:00.000Z");
  await fx.auth.db.insert(aiKeys).values({
    memberId: fx.auth.ownerId,
    provider: "openai",
    credentialEnc: fx.deps.box.encrypt("test-key"),
    model: "mock-model",
    checkedAt: new Date(),
    chosenAt: new Date(),
  });
  const providers = { openai: { complete: async () => "Count your stock." } } as unknown as AiProviders;
  const ctx: JobContext = {
    blog: null,
    timeZone: "Europe/Berlin",
    accounts: fx.deps,
    media: fx.publish.media,
    ai: { db: fx.auth.db, box: fx.deps.box, providers },
    log: () => {},
  };
  const x = await fx.connect("x");
  for (const text of ["One", "Two"])
    await createIdea(
      fx.auth.db,
      fx.ownerGuard,
      { text, appSlug: "gridora", topics: [], plannedFor: "2027-01-14" },
      { timeZone: ctx.timeZone, now: fx.auth.clock.now },
    );
  const saved = await saveAutopilotRule({ accounts: fx.deps, ai: ctx.ai! }, fx.ownerGuard, {
    appSlug: "gridora",
    allIdeas: true,
    accountIds: [x],
    skillId: null,
    provider: "openai",
    leadDays: 2,
    direct: false,
  });
  expect(saved).toEqual({ ok: true });

  expect(allJobs().map((j) => j.name)).toContain(AUTOPILOT_WRITE);
  const modules = autopilotJobs();
  await registerJobs(boss, ctx, modules, { pollingIntervalSeconds: 1 });
  const [sweep] = modules;
  await sweep!.handle(ctx, boss, []);
  await sweep!.handle(ctx, boss, []);

  await expect
    .poll(async () => (await fx.auth.db.select().from(ideas)).map((i) => i.autopilotState), {
      timeout: 20_000,
      interval: 200,
    })
    .toEqual(["written", "written"]);
  const posts = await fx.auth.db.select().from(socialPosts);
  expect(posts.map((p) => p.status)).toEqual(["waiting_approval", "waiting_approval"]);
  expect(new Set(posts.map((p) => p.scheduledAt?.toISOString())).size).toBe(2);
}, 40_000);
