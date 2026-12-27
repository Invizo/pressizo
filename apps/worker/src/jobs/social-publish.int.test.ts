import { spawn } from "node:child_process";
import { resolve } from "node:path";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socialAccounts, socialPosts } from "@studio/core/db/schema";
import { deliverOne } from "@studio/networks/publishing/deliver";
import { queueSocialPost, saveSocialPost } from "@studio/networks/publishing/posts";
import {
  createPublishFixture,
  deliveryById,
  firstDelivery,
  postById,
  type PublishFixture,
} from "@studio/networks/publishing/testing";
import type { NetworkId } from "@studio/networks/media-limits";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createBoss, registerJobs } from "./index";
import { SOCIAL_COMMENT, SOCIAL_PUBLISH_SWEEP, socialPublishJobs } from "./social-publish";

let fx: PublishFixture;
let boss: PgBoss;
let control: ReturnType<typeof mockControl>;

beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
  boss = createBoss(fx.auth.temp.url);
  await boss.start();
});
afterAll(async () => {
  await boss.stop({ graceful: false, timeout: 5000 });
  await fx.close();
});
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  fx.auth.clock.now = new Date();
});

async function queued(account: string, text: string, firstComment: string | null = null) {
  const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
    mainText: text,
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: [account],
    firstComment,
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null });
  if (!q.ok) throw new Error(q.message);
  return { postId: saved.id, delivery: await firstDelivery(fx, saved.id) };
}

/** Runs the kill fixture as a separate process (async: the mock servers live in this process and must keep answering). */
function runKilled(
  env: Record<string, string>,
): Promise<{ signal: string | null; code: number | null; out: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/jobs/social-publish.kill-fixture.ts"], {
      cwd: resolve(__dirname, "../.."),
      env: { ...process.env, ...env },
    });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      done({ signal, code, out });
    });
  });
}

const killEnv = (network: NetworkId | "linkedin", path: string, deliveryId: string) => ({
  KILL_MOCK_URL: fx.mockUrl,
  KILL_AFTER_PATH: path,
  KILL_DATABASE_URL: fx.auth.temp.url,
  KILL_KEY_HEX: fx.secretKeyHex,
  KILL_SETTINGS: JSON.stringify(fx.deps.settings),
  KILL_DELIVERY_ID: deliveryId,
  KILL_NETWORK: network,
});

async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
}

describe("social publishing jobs on pg-boss", () => {
  it("is skipped without media storage or account settings", async () => {
    const lines: string[] = [];
    const names = await registerJobs(
      boss,
      { blog: null, timeZone: "Europe/Berlin", log: (l) => lines.push(l) },
      socialPublishJobs(),
    );
    expect(names).toEqual([]);
    expect(lines.join("\n")).toContain("not available");
  });

  it("the sweep queues a due delivery once and the post is sent once, even when the sweep runs again", async () => {
    const x = await fx.connect("x");
    const ctx = {
      blog: null,
      timeZone: "Europe/Berlin",
      accounts: fx.deps,
      media: fx.publish.media,
      log: () => {},
    };
    const names = await registerJobs(boss, ctx, socialPublishJobs({ sleep: async () => {} }), {
      pollingIntervalSeconds: 1,
    });
    expect(names).toEqual([SOCIAL_PUBLISH_SWEEP, "social-publish-delivery", SOCIAL_COMMENT]);
    const { delivery } = await queued(x, "Sent by the worker");
    await boss.send(SOCIAL_PUBLISH_SWEEP);
    await boss.send(SOCIAL_PUBLISH_SWEEP);
    const row = await until(
      () => deliveryById(fx, delivery.id),
      (r) => r.status === "published",
    );
    expect(row.status).toBe("published");
    await boss.send(SOCIAL_PUBLISH_SWEEP);
    await new Promise((r) => setTimeout(r, 2500));
    expect(await control.posted()).toHaveLength(1);
  });

  it("a later sweep adds the first comment once", async () => {
    const x = await fx.connect("x");
    const { delivery } = await queued(x, "With a comment", "More in the guide.");
    await boss.send(SOCIAL_PUBLISH_SWEEP);
    await until(
      () => deliveryById(fx, delivery.id),
      (r) => r.status === "published",
    );
    await boss.send(SOCIAL_PUBLISH_SWEEP);
    const row = await until(
      () => deliveryById(fx, delivery.id),
      (r) => r.commentStatus === "published",
    );
    expect(row.commentStatus).toBe("published");
    expect(await control.posted()).toHaveLength(2);
    const again = await boss.send(SOCIAL_PUBLISH_SWEEP);
    const sweep = await until(
      () => boss.getJobById(SOCIAL_PUBLISH_SWEEP, again!),
      (job) => job?.state === "completed",
    );
    expect(sweep?.state).toBe("completed");
    // Whatever that sweep queued has run too.
    const open = await until(
      async () => (await boss.findJobs(SOCIAL_COMMENT)).filter((job) => job.state !== "completed"),
      (jobs) => jobs.length === 0,
    );
    expect(open).toEqual([]);
    expect(await control.posted()).toHaveLength(2);
  });
});

const CREATE_CALL: Record<string, string> = {
  x: "/tweets",
  linkedin: "/rest/posts",
  bluesky: "createRecord",
  facebook: "/feed",
  threads: "threads_publish",
};

describe("a worker killed right after the network accepted the post", () => {
  it.each(Object.keys(CREATE_CALL) as NetworkId[])(
    "%s: on restart the Studio finds the post and does not send a second one",
    async (network) => {
      const account = await fx.connect(network);
      const { postId, delivery } = await queued(account, `Kill test ${network} ${Date.now()}`);

      const child = await runKilled(killEnv(network, CREATE_CALL[network]!, delivery.id));
      // SIGKILL: the process never reached its own code after the network answered.
      expect(child.signal ?? `exit ${child.code}`, child.out).toBe("SIGKILL");

      expect(await control.posted({ network })).toHaveLength(1);
      const stuck = await deliveryById(fx, delivery.id);
      expect(stuck.status).toBe("sending");
      expect(stuck.remoteId).toBeNull();
      expect(stuck.attemptId).toBeTruthy();

      // A live worker's claim is respected; a row older than the stale limit is taken over.
      fx.auth.clock.now = new Date(Date.now() + 60_000);
      const early = await deliverOne({ ...fx.publish, staleSendingSeconds: 900 }, delivery.id);
      expect(early).toMatchObject({ done: "skipped" });

      const restarted = await deliverOne({ ...fx.publish, staleSendingSeconds: 30 }, delivery.id);
      expect(restarted).toMatchObject({ done: "published", recovered: true });
      const after = await deliveryById(fx, delivery.id);
      expect(after.status).toBe("published");
      expect(after.remoteId).toBeTruthy();
      expect(after.remoteUrl).toBeTruthy();
      // The one thing that matters: still exactly one post on the network.
      expect(await control.posted({ network })).toHaveLength(1);
      const post = await postById(fx, postId);
      expect(post.status).toBe("published");
    },
    90_000,
  );

  it("when the look-up itself fails after a crash, nothing is sent and the delivery waits", async () => {
    const account = await fx.connect("linkedin");
    const { delivery } = await queued(account, `Lookup fails ${Date.now()}`);
    const child = await runKilled(killEnv("linkedin", "/rest/posts", delivery.id));
    expect(child.signal, child.out).toBe("SIGKILL");
    await control.fail({ service: "linkedin", status: 503, times: 1, method: "GET" });
    fx.auth.clock.now = new Date(Date.now() + 60_000);
    const out = await deliverOne({ ...fx.publish, staleSendingSeconds: 30 }, delivery.id);
    expect(out.done).toBe("retry");
    expect(await control.posted({ network: "linkedin" })).toHaveLength(1);
    fx.auth.clock.advance(6 * 60_000);
    expect(await deliverOne({ ...fx.publish, staleSendingSeconds: 30 }, delivery.id)).toMatchObject({
      done: "published",
      recovered: true,
    });
    expect(await control.posted({ network: "linkedin" })).toHaveLength(1);
  }, 90_000);
});
