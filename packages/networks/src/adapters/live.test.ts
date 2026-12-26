import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NETWORK_IDS } from "../media-limits";
import { startAdapterMock, instantSleep, type AdapterMock } from "./testing";
import { LIVE_SPECS, formatLive, planLive, runLive } from "./live";

describe("live smoke plan", () => {
  it("skips every network with the variable names when nothing is set", () => {
    const plan = planLive({});
    expect(plan.map((p) => p.status)).toEqual(NETWORK_IDS.map(() => "skipped"));
    const text = formatLive(plan.map((p) => p));
    for (const id of NETWORK_IDS) for (const name of LIVE_SPECS[id].required) expect(text).toContain(name);
    expect(text).toContain("skipped for all networks (no LIVE_* variables set)");
  });

  it("says what is missing when a network is only partly set up", () => {
    const plan = planLive({ LIVE_X_ACCESS_TOKEN: "t" });
    const x = plan.find((p) => p.network === "x")!;
    expect(x).toMatchObject({ status: "skipped", missing: ["LIVE_X_USER_ID"] });
    expect(formatLive([x])).toContain("only partly set up, missing LIVE_X_USER_ID");
  });
});

describe("live smoke run, pointed at the mock servers", () => {
  let m: AdapterMock;
  let video: string;
  beforeAll(async () => {
    m = await startAdapterMock();
    const dir = await mkdtemp(join(tmpdir(), "live-smoke-"));
    video = join(dir, "clip.mp4");
    await writeFile(video, Buffer.alloc(4096, 7));
  });
  afterAll(() => m.mock.close());

  it("posts, reads back and deletes on each network, and does not post on Instagram", async () => {
    await m.control.reset();
    // Tokens are made by the mock; each is issued by signing in the way the adapters do in their contract tests.
    const { connectAdapter } = await import("./testing");
    const creds: Record<string, { accessToken: string; target: string; pageId?: string }> = {};
    for (const id of NETWORK_IDS) {
      const c = await connectAdapter(m, id);
      creds[id] = {
        accessToken: c.credentials.accessToken,
        target: c.target.externalId,
        pageId: c.credentials.pageId,
      };
    }
    const env = {
      LIVE_X_ACCESS_TOKEN: creds.x!.accessToken,
      LIVE_X_USER_ID: creds.x!.target,
      LIVE_X_API_URL: `${m.base}/x`,
      LIVE_LINKEDIN_ACCESS_TOKEN: creds.linkedin!.accessToken,
      LIVE_LINKEDIN_AUTHOR_URN: creds.linkedin!.target,
      LIVE_LINKEDIN_API_URL: `${m.base}/linkedin`,
      LIVE_BLUESKY_HANDLE: "studio-mock.bsky.social",
      LIVE_BLUESKY_APP_PASSWORD: "app-pass-word-test",
      LIVE_BLUESKY_API_URL: `${m.base}/bluesky`,
      LIVE_FACEBOOK_PAGE_ID: creds.facebook!.target,
      LIVE_FACEBOOK_PAGE_TOKEN: creds.facebook!.accessToken,
      LIVE_FACEBOOK_API_URL: `${m.base}/meta`,
      LIVE_INSTAGRAM_ACCOUNT_ID: creds.instagram!.target,
      LIVE_INSTAGRAM_PAGE_TOKEN: creds.instagram!.accessToken,
      LIVE_THREADS_USER_ID: creds.threads!.target,
      LIVE_THREADS_ACCESS_TOKEN: creds.threads!.accessToken,
      LIVE_THREADS_API_URL: `${m.base}/threads`,
      LIVE_YOUTUBE_CHANNEL_ID: creds.youtube!.target,
      LIVE_YOUTUBE_ACCESS_TOKEN: creds.youtube!.accessToken,
      LIVE_YOUTUBE_VIDEO_FILE: video,
      LIVE_YOUTUBE_API_URL: `${m.base}/youtube`,
    };
    const outcomes = await runLive(env, { sleep: instantSleep });
    const failed = outcomes.filter((o) => o.status === "failed");
    expect(failed).toEqual([]);
    expect(outcomes.map((o) => o.status)).toEqual(NETWORK_IDS.map(() => "passed"));
    const instagram = outcomes.find((o) => o.network === "instagram")!;
    expect(instagram).toMatchObject({
      steps: expect.arrayContaining(["no post made: this network's API cannot delete one"]),
    });
    // Everything posted was deleted again, except nothing was posted on Instagram.
    const posted = await m.control.posted();
    expect(posted.filter((p) => p.network === "instagram")).toHaveLength(0);
    expect(posted.length).toBe(NETWORK_IDS.length - 1);
  });

  it("the network guard still stops a run aimed at the real host, so no test can post for real", async () => {
    const [outcome] = (
      await runLive({ LIVE_X_ACCESS_TOKEN: "t", LIVE_X_USER_ID: "1" }, { sleep: instantSleep })
    ).filter((o) => o.network === "x");
    expect(outcome).toMatchObject({ status: "failed", steps: [] });
    expect((outcome as { error: string }).error).toMatch(/blocked|guard|real network/i);
  });

  it("reports a failure with the steps done so far", async () => {
    await m.control.reset();
    const outcomes = await runLive(
      { LIVE_X_ACCESS_TOKEN: "wrong", LIVE_X_USER_ID: "1", LIVE_X_API_URL: `${m.base}/x` },
      { sleep: instantSleep },
    );
    expect(outcomes.find((o) => o.network === "x")).toMatchObject({ status: "failed", steps: [] });
    expect(formatLive(outcomes)).toContain("x: FAILED");
  });
});
