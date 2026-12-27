import { describe, expect, it } from "vitest";
import { buildFacets, rkeyFor } from "./bluesky";
import { commentContract, errorClassContract, removeContract, useAdapterFixture } from "./contract-suite";
import { PermanentError } from "./errors";
import { imageMedia, videoMedia } from "./testing";

const fixture = useAdapterFixture("bluesky");
const text = (t = "Hello from the contract test") => ({ text: t, media: [] });

describe("Bluesky facets", () => {
  it("uses UTF-8 byte offsets, not characters", () => {
    const facets = buildFacets("héllo \u{1F600} https://example.com/a.");
    const link = facets.find((f) => f.features[0]!.$type.endsWith("#link"))!;
    expect(link.features[0]!.uri).toBe("https://example.com/a");
    const bytes = new TextEncoder().encode("héllo \u{1F600} ");
    expect(link.index.byteStart).toBe(bytes.length);
    expect(link.index.byteEnd - link.index.byteStart).toBe("https://example.com/a".length);
  });
  it("finds hashtags and skips numbers", () => {
    const tags = buildFacets("#launch day #1 and #news.").map((f) => f.features[0]!.tag);
    expect(tags).toEqual(["launch", "news"]);
  });
  it("makes a valid 13 character record key from the attempt id, the same every time", () => {
    expect(rkeyFor("a")).toMatch(/^[2-7a-j][2-7a-z]{12}$/);
    expect(rkeyFor("a")).toBe(rkeyFor("a"));
    expect(rkeyFor("a")).not.toBe(rkeyFor("b"));
  });
});

describe("Bluesky adapter against the mock", () => {
  it("has no redirect sign-in and lists its one account", async () => {
    const { c } = fixture();
    expect(c.adapter.authorizeUrl({ state: "s", pkce: null, redirectUri: "x" })).toBeNull();
    const [t] = await c.adapter.listTargets(c.credentials);
    expect(t).toMatchObject({
      externalId: "did:plc:mockuser000000000000001",
      kind: "account",
      handle: "@studio-mock.bsky.social",
    });
    const next = await c.adapter.refresh(c.credentials);
    expect(next.accessToken).not.toBe(c.credentials.accessToken);
  });

  it("publishes a post record with link facets and returns the address and web link", async () => {
    const { c, control } = fixture();
    const result = await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Read it", media: [], link: { url: "https://example.com/blog/one" } },
      "b-1",
    );
    expect(result.remoteId).toMatch(/^at:\/\/did:plc:.*\/app\.bsky\.feed\.post\/[2-7a-z]{13}$/);
    expect(result.url).toMatch(/^https:\/\/bsky\.app\/profile\/studio-mock\.bsky\.social\/post\//);
    const posted = (await control.posted({ service: "bluesky" }))[0]!;
    expect(posted.text).toBe("Read it https://example.com/blog/one");
    expect(posted.extra.facets).toHaveLength(1);
    const req = (await control.requests({ service: "bluesky" })).find((r) =>
      r.path.endsWith("createRecord"),
    )!;
    expect(
      (req.body as { record: { embed: { $type: string; external: { uri: string } } } }).record.embed,
    ).toMatchObject({
      $type: "app.bsky.embed.external",
      external: { uri: "https://example.com/blog/one" },
    });
  });

  it("uploads image blobs with alt text", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "pics", media: [imageMedia("a.jpg"), imageMedia("b.png", "image/png", null)] },
      "b-2",
    );
    expect((await control.posted({ service: "bluesky" }))[0]!.mediaIds).toHaveLength(2);
  });

  it("uploads a video blob into a video embed", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "clip", media: [videoMedia()] }, "b-3");
    expect((await control.posted({ service: "bluesky" }))[0]!.mediaIds).toHaveLength(1);
  });

  it("an image over 1,000,000 bytes is refused as permanent", async () => {
    const { c } = fixture();
    const big = { ...imageMedia(), read: async () => new Uint8Array(1_000_001), sizeBytes: 1_000_001 };
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "big", media: [big] }, "b-4"),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it("sending the same attempt again returns the existing post and posts nothing new", async () => {
    const { c, control } = fixture();
    const first = await c.adapter.publish(c.credentials, c.target, text(), "b-same");
    const second = await c.adapter.publish(c.credentials, c.target, text(), "b-same");
    expect(second.remoteId).toBe(first.remoteId);
    expect(await control.posted({ service: "bluesky" })).toHaveLength(1);
  });

  it("finds recent posts and reads likes, reposts and replies plus followers", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 1000);
    const made = await c.adapter.publish(c.credentials, c.target, text("find me"), "b-5");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toEqual([made.remoteId]);
    expect(found[0]!.text).toBe("find me");
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(Object.keys(snap!.metrics)).toEqual(["likeCount", "repostCount", "replyCount", "quoteCount"]);
    expect(await c.adapter.followers(c.credentials, c.target)).toBeGreaterThan(0);
  });

  it("deletes the session on revoke", async () => {
    const { c } = fixture();
    expect(await c.adapter.revoke(c.credentials)).toBe("revoked");
  });

  removeContract("bluesky", fixture, () => text("remove me"));
  errorClassContract("bluesky", fixture, () => text("error case"));
  commentContract("bluesky", fixture, () => text("error case"));
});
