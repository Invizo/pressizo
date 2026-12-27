import { describe, expect, it } from "vitest";
import { commentContract, errorClassContract, removeContract, useAdapterFixture } from "./contract-suite";
import { PermanentError, TemporaryError } from "./errors";
import { createThreadsAdapter } from "./threads";
import { imageMedia, videoMedia } from "./testing";

const fixture = useAdapterFixture("threads");
const text = (t = "Hello from the contract test") => ({ text: t, media: [] });

describe("Threads adapter against the mock", () => {
  it("connects and refreshes the long-lived token", async () => {
    const { c } = fixture();
    expect(c.target.externalId).toBe("400000000000001");
    const next = await c.adapter.refresh(c.credentials);
    expect(next.accessToken).toBeTruthy();
  });

  it("publishes a text post with its link card and returns the permalink", async () => {
    const { c, control } = fixture();
    const r = await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Read it", media: [], link: { url: "https://example.com/blog/one" } },
      "t-1",
    );
    expect(r.url).toBe(`https://www.threads.com/@studio_mock/post/${r.remoteId}`);
    const posted = (await control.posted({ service: "threads" }))[0]!;
    expect(posted.text).toBe("Read it https://example.com/blog/one");
    expect(posted.extra).toMatchObject({ link: "https://example.com/blog/one" });
  });

  it("an image post is created from the signed address with alt text", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "pic", media: [imageMedia()] }, "t-2");
    const create = (await control.requests({ service: "threads" })).find(
      (x) => x.path.endsWith("/threads") && x.method === "POST",
    )!;
    expect(create.body).toMatchObject({
      media_type: "IMAGE",
      image_url: "https://media.example.com/signed/photo.jpg?sig=test",
      alt_text: "A test picture",
    });
  });

  it("a video container stays IN_PROGRESS for a few polls and then finishes", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "clip", media: [videoMedia()] }, "t-3");
    const polls = (await control.requests({ service: "threads" })).filter(
      (x) => x.method === "GET" && x.query.fields?.startsWith("status"),
    );
    expect(polls).toHaveLength(3);
    expect(await control.posted({ service: "threads" })).toHaveLength(1);
  });

  it("a container that never finishes is a temporary error with nothing published", async () => {
    const { c, control } = fixture();
    const waits: number[] = [];
    const stuck: typeof fetch = async (input, init) =>
      String(input).includes("fields=status")
        ? Response.json({ id: "1", status: "IN_PROGRESS" })
        : fetch(input, init);
    const adapter = createThreadsAdapter({
      ...c.deps,
      fetch: stuck,
      sleep: async (ms) => void waits.push(ms),
    });
    const error = await adapter
      .publish(c.credentials, c.target, { text: "slow", media: [videoMedia()] }, "t-4")
      .catch((e) => e);
    expect(error).toBeInstanceOf(TemporaryError);
    expect(await control.posted({ service: "threads" })).toHaveLength(0);
  });

  it("a rejected file ends in ERROR and is permanent", async () => {
    const { c } = fixture();
    const bad = { ...imageMedia(), publicUrl: async () => "https://media.example.com/mock-fail.jpg" };
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "bad", media: [bad] }, "t-5"),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it("several files become a carousel with the text on the carousel", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Many", media: [imageMedia("a.jpg"), imageMedia("b.jpg")] },
      "t-6",
    );
    const creates = (await control.requests({ service: "threads" })).filter(
      (x) => x.path.endsWith("/threads") && x.method === "POST",
    );
    expect(creates).toHaveLength(3);
    expect(creates[2]!.body).toMatchObject({ media_type: "CAROUSEL", text: "Many" });
    expect((await control.posted({ service: "threads" }))[0]!.mediaIds).toHaveLength(2);
  });

  it("finds recent posts, reads insights under Threads' names and the follower count", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 2000);
    const made = await c.adapter.publish(c.credentials, c.target, text("find me"), "t-7");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toEqual([made.remoteId]);
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(Object.keys(snap!.metrics)).toEqual(
      expect.arrayContaining(["views", "likes", "replies", "reposts", "quotes"]),
    );
    expect(await c.adapter.followers(c.credentials, c.target)).toBeGreaterThan(0);
  });

  removeContract("threads", fixture, () => text("remove me"));
  errorClassContract("threads", fixture, () => text("error case"));
  commentContract("threads", fixture, () => text("error case"));
});
