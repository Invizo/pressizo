import { describe, expect, it } from "vitest";
import { commentContract, errorClassContract, useAdapterFixture } from "./contract-suite";
import { createInstagramAdapter } from "./instagram";
import { PermanentError, TemporaryError } from "./errors";
import { imageMedia, videoMedia } from "./testing";

const fixture = useAdapterFixture("instagram");
const photo = (over = {}) => ({ text: "Caption here", media: [imageMedia()], ...over });

describe("Instagram adapter against the mock", () => {
  it("connects through the linked Page and targets the Instagram account", async () => {
    const { c } = fixture();
    expect(c.target.externalId).toBe("300000000000001");
    expect(c.credentials.pageId).toBe("200000000000001");
  });

  it("refuses a post without media before calling the network", async () => {
    const { c, control } = fixture();
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "no media", media: [] }, "i-0"),
    ).rejects.toBeInstanceOf(PermanentError);
    expect(await control.requests({ service: "meta" })).toSatisfy((r: unknown[]) =>
      r.every((x) => !(x as { path: string }).path.endsWith("/media")),
    );
  });

  it("creates a container from the signed address, polls, publishes and returns the permalink", async () => {
    const { c, control } = fixture();
    const r = await c.adapter.publish(c.credentials, c.target, photo(), "i-1");
    expect(r.remoteId).toMatch(/^\d+$/);
    expect(r.url).toBe(`https://www.instagram.com/p/${r.remoteId}/`);
    const posted = (await control.posted({ service: "meta" }))[0]!;
    expect(posted).toMatchObject({ network: "instagram", text: "Caption here" });
    expect(posted.mediaIds[0]).toBe("https://media.example.com/signed/photo.jpg?sig=test");
    const create = (await control.requests({ service: "meta" })).find(
      (x) => x.path.endsWith("/media") && x.method === "POST",
    )!;
    expect(create.body).toMatchObject({ alt_text: "A test picture" });
  });

  it("a video becomes a Reel that stays IN_PROGRESS for a few polls and then finishes", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "Reel", media: [videoMedia()] }, "i-2");
    const reqs = await control.requests({ service: "meta" });
    const create = reqs.find((x) => x.path.endsWith("/media") && x.method === "POST")!;
    expect(create.body).toMatchObject({ media_type: "REELS" });
    expect(
      reqs.filter(
        (x) =>
          x.method === "GET" &&
          /^\/(v[\d.]+\/)?\d+$/.test(x.path) &&
          "fields" in x.query &&
          x.query.fields!.startsWith("status_code"),
      ).length,
    ).toBe(3);
    expect(await control.posted({ service: "meta" })).toHaveLength(1);
  });

  it("a container still IN_PROGRESS after every wait is a temporary error and nothing is published", async () => {
    const { c, control } = fixture();
    const waits: number[] = [];
    // The mock finishes a video on the third poll, so a fetch that never says FINISHED stands in for a slow network.
    const stuck: typeof fetch = async (input, init) =>
      String(input).includes("status_code")
        ? Response.json({ id: "1", status_code: "IN_PROGRESS" })
        : fetch(input, init);
    const adapter = createInstagramAdapter({
      ...c.deps,
      fetch: stuck,
      sleep: async (ms) => void waits.push(ms),
    });
    const error = await adapter
      .publish(c.credentials, c.target, { text: "slow", media: [videoMedia()] }, "i-3")
      .catch((e) => e);
    expect(error).toBeInstanceOf(TemporaryError);
    expect(waits.length).toBeGreaterThan(5);
    expect(Math.max(...waits)).toBe(60_000);
    expect(await control.posted({ service: "meta" })).toHaveLength(0);
  });

  it("a rejected file ends in ERROR and is permanent", async () => {
    const { c } = fixture();
    const bad = { ...imageMedia(), publicUrl: async () => "https://media.example.com/mock-fail.jpg" };
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "bad", media: [bad] }, "i-4"),
    ).rejects.toMatchObject({ kind: "permanent", reason: "content" });
  });

  it("a carousel creates one container per item, then a carousel container with the caption", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Many", media: [imageMedia("a.jpg"), videoMedia("b.mp4"), imageMedia("c.jpg")] },
      "i-5",
    );
    const creates = (await control.requests({ service: "meta" })).filter(
      (x) => x.path.endsWith("/media") && x.method === "POST",
    );
    expect(creates).toHaveLength(4);
    expect(creates[0]!.body).toMatchObject({ is_carousel_item: true });
    expect(creates[1]!.body).toMatchObject({ media_type: "VIDEO", is_carousel_item: true });
    expect(creates[3]!.body).toMatchObject({ media_type: "CAROUSEL", caption: "Many" });
    const posted = (await control.posted({ service: "meta" }))[0]!;
    expect(posted.mediaIds).toHaveLength(3);
  });

  it("finds recent media, reads insights under Instagram's names and the follower count", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 2000);
    const made = await c.adapter.publish(c.credentials, c.target, photo({ text: "find me" }), "i-6");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toEqual([made.remoteId]);
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(Object.keys(snap!.metrics)).toEqual(expect.arrayContaining(["reach", "likes", "comments"]));
    expect(await c.adapter.followers(c.credentials, c.target)).toBeGreaterThan(0);
  });

  errorClassContract("instagram", fixture, () => photo({ text: "error case" }));
  commentContract("instagram", fixture, () => photo({ text: "error case" }));
});
