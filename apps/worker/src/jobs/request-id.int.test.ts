import { Writable } from "node:stream";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socialAccounts, socialPosts } from "@studio/core/db/schema";
import { getAccountCredentials } from "@studio/networks/accounts/keepalive";
import { withRequestId } from "@studio/core/logging/context";
import { initLogger } from "@studio/core/logging/logger";
import { queueSocialPost, saveSocialPost } from "@studio/networks/publishing/posts";
import {
  createPublishFixture,
  firstDelivery,
  type PublishFixture,
} from "@studio/networks/publishing/testing";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { socialPublishJobs } from "./social-publish";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
const lines: Record<string, unknown>[] = [];

beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
  initLogger({
    service: "worker",
    level: "debug",
    destination: new Writable({
      write(chunk, _enc, done) {
        for (const l of String(chunk).split("\n").filter(Boolean)) lines.push(JSON.parse(l));
        done();
      },
    }),
  });
});
afterAll(async () => fx.close());
beforeEach(async () => {
  resetAll();
  lines.length = 0;
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
});

describe("one request ID from the web request to the worker", () => {
  it("a failed publish logs a web line and a worker line with the same ID and no token", async () => {
    const account = await fx.connect("x");
    await control.fail({ service: "x", status: 403 });
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
      mainText: "Private launch wording",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [account],
    });
    if (!saved.ok) throw new Error(saved.message);
    // The web side: the proxy gave the request this ID before the route ran.
    await withRequestId("req-abc-12345", () =>
      queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null }),
    );
    const delivery = await firstDelivery(fx, saved.id);
    expect(delivery.requestId).toBe("req-abc-12345");

    // The worker side: a separate job run, which only knows the delivery.
    const deliver = socialPublishJobs({ sleep: async () => {} }).find(
      (j) => j.name === "social-publish-delivery",
    )!;
    const ctx = {
      blog: null,
      timeZone: "Europe/Berlin",
      accounts: fx.deps,
      media: fx.publish.media,
      log: () => {},
    };
    await deliver.handle(ctx, {} as PgBoss, [{ id: "job-1", data: { deliveryId: delivery.id } } as never]);

    const web = lines.find((l) => l.event === "social.queued");
    const worker = lines.find((l) => l.event === "social.delivery");
    expect(web?.requestId).toBe("req-abc-12345");
    expect(worker?.requestId).toBe("req-abc-12345");
    expect(worker?.result).toMatch(/failed|retry/);

    const { credentials } = await getAccountCredentials(fx.deps, account);
    const all = JSON.stringify(lines);
    expect(all).not.toContain(credentials.accessToken);
    expect(all).not.toContain("Private launch wording");
  });
});
