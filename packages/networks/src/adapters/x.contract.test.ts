import { describe, expect, it } from "vitest";
import { commentContract, errorClassContract, removeContract, useAdapterFixture } from "./contract-suite";
import { PermanentError } from "./errors";
import { imageMedia, videoMedia } from "./testing";

const fixture = useAdapterFixture("x");
const text = (t = "Hello from the contract test") => ({ text: t, media: [] });

describe("X adapter against the mock", () => {
  it("shows its limits and the auth round trip works", async () => {
    const { c } = fixture();
    expect(c.adapter.limits.text.max).toBe(280);
    expect(c.credentials.refreshToken).toBeTruthy();
    expect(c.target.externalId).toBe("1000000001");
    const next = await c.adapter.refresh(c.credentials);
    expect(next.accessToken).not.toBe(c.credentials.accessToken);
  });

  it("publishes text with the idempotency key and returns id and url", async () => {
    const { c, control } = fixture();
    const result = await c.adapter.publish(
      c.credentials,
      { ...c.target, handle: "@studio_mock" },
      text(),
      "attempt-1",
    );
    expect(result.remoteId).toMatch(/^\d+$/);
    expect(result.url).toBe(`https://x.com/studio_mock/status/${result.remoteId}`);
    const posted = await control.posted({ service: "x" });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.text).toBe("Hello from the contract test");
    const requests = await control.requests({ service: "x" });
    expect(requests.find((r) => r.path.endsWith("/2/tweets"))!.headers["idempotency-key"]).toBe("attempt-1");
  });

  it("sending the same attempt twice does not create a second post", async () => {
    const { c, control } = fixture();
    const first = await c.adapter.publish(c.credentials, c.target, text(), "attempt-same");
    const second = await c.adapter.publish(c.credentials, c.target, text(), "attempt-same");
    expect(second.remoteId).toBe(first.remoteId);
    expect(await control.posted({ service: "x" })).toHaveLength(1);
  });

  it("appends the link to the text", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Read this", media: [], link: { url: "https://example.com/blog/one" } },
      "k",
    );
    expect((await control.posted({ service: "x" }))[0]!.text).toBe("Read this https://example.com/blog/one");
  });

  it("uploads an image with alt text before posting", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "With picture", media: [imageMedia()] },
      "k-img",
    );
    const posted = (await control.posted({ service: "x" }))[0]!;
    expect(posted.mediaIds).toHaveLength(1);
    const paths = (await control.requests({ service: "x" })).map((r) => r.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/2/media/upload/initialize",
        expect.stringMatching(/\/append$/),
        expect.stringMatching(/\/finalize$/),
        "/2/media/metadata",
      ]),
    );
  });

  it("waits for a video to finish processing", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "Clip", media: [videoMedia()] }, "k-vid");
    const paths = (await control.requests({ service: "x" })).map((r) => r.path);
    expect(paths.filter((p) => p === "/2/media/upload")).toHaveLength(1);
    expect(await control.posted({ service: "x" })).toHaveLength(1);
  });

  it("a rejected media upload is permanent when the network says the file is bad", async () => {
    const { c, control } = fixture();
    await control.fail({ service: "x", status: 400, pathIncludes: "/finalize", times: 1 });
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "x", media: [imageMedia()] }, "k"),
    ).rejects.toBeInstanceOf(PermanentError);
    expect(await control.posted({ service: "x" })).toHaveLength(0);
  });

  it("finds posts made since a time, for crash recovery", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 1000);
    const made = await c.adapter.publish(c.credentials, c.target, text("recover me"), "k-find");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toContain(made.remoteId);
    expect(found.find((p) => p.remoteId === made.remoteId)!.text).toBe("recover me");
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
  });

  it("reads metrics under X's own names and the follower count", async () => {
    const { c } = fixture();
    const made = await c.adapter.publish(c.credentials, c.target, text(), "k-m");
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(snap!.remoteId).toBe(made.remoteId);
    expect(Object.keys(snap!.metrics)).toEqual(
      expect.arrayContaining(["like_count", "reply_count", "retweet_count", "impression_count"]),
    );
    expect(await c.adapter.followers(c.credentials, c.target)).toBeGreaterThan(0);
  });

  it("revokes both tokens", async () => {
    const { c } = fixture();
    expect(await c.adapter.revoke(c.credentials)).toBe("revoked");
  });

  removeContract("x", fixture, () => text("remove me"));
  errorClassContract("x", fixture, () => text("error case"));
  commentContract("x", fixture, () => text("error case"));
});
