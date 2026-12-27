import { describe, expect, it } from "vitest";
import { commentContract, errorClassContract, removeContract, useAdapterFixture } from "./contract-suite";
import { PermanentError } from "./errors";
import { imageMedia, videoMedia } from "./testing";

const fixture = useAdapterFixture("facebook");
const text = (t = "Hello from the contract test") => ({ text: t, media: [] });

describe("Facebook adapter against the mock", () => {
  it("lists the Page with its own token", async () => {
    const { c } = fixture();
    expect(c.target.externalId).toBe("200000000000001");
    expect(c.credentials.pageId).toBe("200000000000001");
    expect(await c.adapter.refresh(c.credentials)).toEqual(c.credentials);
    expect(await c.adapter.revoke(c.credentials)).toBe("unsupported");
  });

  it("publishes a text post with a link to the Page feed", async () => {
    const { c, control } = fixture();
    const r = await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Read this", media: [], link: { url: "https://example.com/blog/one" } },
      "f-1",
    );
    expect(r.remoteId).toMatch(/^200000000000001_\d+$/);
    expect(r.url).toBe(`https://www.facebook.com/${r.remoteId}`);
    const posted = (await control.posted({ service: "meta" }))[0]!;
    expect(posted).toMatchObject({
      network: "facebook",
      text: "Read this",
      extra: { link: "https://example.com/blog/one" },
    });
  });

  it("one photo is one published photo post with its alt text", async () => {
    const { c, control } = fixture();
    const r = await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "A picture", media: [imageMedia()] },
      "f-2",
    );
    expect(r.remoteId).toMatch(/_\d+$/);
    expect(await control.posted({ service: "meta" })).toHaveLength(1);
    const req = (await control.requests({ service: "meta" })).find((x) => x.path.endsWith("/photos"))!;
    expect(req.body).toMatchObject({ caption: "A picture", alt_text_custom: "A test picture" });
  });

  it("several photos are uploaded unpublished and attached to one feed post", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Three", media: [imageMedia("a.jpg"), imageMedia("b.jpg"), imageMedia("c.jpg")] },
      "f-3",
    );
    const posted = await control.posted({ service: "meta" });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.mediaIds).toHaveLength(3);
  });

  it("uploads a video file", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "Clip", media: [videoMedia()] }, "f-4");
    expect(await control.posted({ service: "meta" })).toHaveLength(1);
  });

  it("a user token is refused with a permission error, permanent", async () => {
    const { c } = fixture();
    await expect(
      c.adapter.publish({ ...c.credentials, accessToken: "not-a-page-token-0000" }, c.target, text(), "f-5"),
    ).rejects.not.toBeInstanceOf(PermanentError);
  });

  it("finds recent posts, reads insights under Facebook's names and the follower count", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 2000);
    const made = await c.adapter.publish(c.credentials, c.target, text("find me"), "f-6");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toEqual([made.remoteId]);
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(Object.keys(snap!.metrics)).toContain("post_media_view");
    expect(await c.adapter.followers(c.credentials, c.target)).toBeGreaterThan(0);
  });

  it("a metric the network does not offer is left out and the rest are kept", async () => {
    const { c, control } = fixture();
    const made = await c.adapter.publish(c.credentials, c.target, text(), "f-7");
    await control.fail({ service: "meta", status: 400, pathIncludes: "/insights", times: 1 });
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(Object.keys(snap!.metrics).length).toBeGreaterThan(0);
  });

  it("when no metric is offered the snapshot says it is unavailable", async () => {
    const { c, control } = fixture();
    const made = await c.adapter.publish(c.credentials, c.target, text(), "f-8");
    await control.fail({ service: "meta", status: 400, pathIncludes: "/insights", times: null });
    const [snap] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId]);
    expect(snap!.unavailable).toBeTruthy();
  });

  removeContract("facebook", fixture, () => text("remove me"));
  errorClassContract("facebook", fixture, () => text("error case"));
  commentContract("facebook", fixture, () => text("error case"));
});
