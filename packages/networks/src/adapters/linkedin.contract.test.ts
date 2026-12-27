import { describe, expect, it } from "vitest";
import { commentContract, errorClassContract, removeContract, useAdapterFixture } from "./contract-suite";
import { escapeCommentary } from "./linkedin";
import { imageMedia, videoMedia } from "./testing";

const fixture = useAdapterFixture("linkedin");
const text = (t = "Hello from the contract test") => ({ text: t, media: [] });

describe("LinkedIn adapter against the mock", () => {
  it("lists the member and the company page", async () => {
    const { c } = fixture();
    const targets = await c.adapter.listTargets(c.credentials);
    expect(targets.map((t) => t.externalId)).toEqual([
      "urn:li:person:mockperson01",
      "urn:li:organization:5000001",
    ]);
  });

  it("publishes as the member with the version header and returns id and url", async () => {
    const { c, control } = fixture();
    const result = await c.adapter.publish(c.credentials, c.target, text(), "a-1");
    expect(result.remoteId).toMatch(/^urn:li:share:\d+$/);
    expect(result.url).toBe(`https://www.linkedin.com/feed/update/${result.remoteId}/`);
    const req = (await control.requests({ service: "linkedin" })).find(
      (r) => r.path === "/rest/posts" && r.method === "POST",
    )!;
    expect(req.headers["linkedin-version"]).toBe("202611");
    expect(req.headers["x-restli-protocol-version"]).toBe("2.0.0");
    expect(req.body).toMatchObject({
      author: "urn:li:person:mockperson01",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
      distribution: { feedDistribution: "MAIN_FEED" },
    });
  });

  it("publishes as the company page", async () => {
    const { c, control } = fixture();
    const org = (await c.adapter.listTargets(c.credentials)).find((t) => t.kind === "company_page")!;
    await c.adapter.publish(org.credentials, { externalId: org.externalId }, text("For the page"), "a-2");
    expect((await control.posted({ service: "linkedin" }))[0]!.accountId).toBe("urn:li:organization:5000001");
  });

  it("escapes markup characters but keeps hashtags", () => {
    expect(escapeCommentary("Save (20%) #news @everyone [x] a_b")).toBe(
      "Save \\(20%\\) #news \\@everyone \\[x\\] a\\_b",
    );
  });

  it("one image goes in content.media with alt text, several in multiImage", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(c.credentials, c.target, { text: "one", media: [imageMedia()] }, "a-3");
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "two", media: [imageMedia("a.jpg"), imageMedia("b.jpg")] },
      "a-4",
    );
    const posts = (await control.requests({ service: "linkedin" })).filter(
      (r) => r.path === "/rest/posts" && r.method === "POST",
    );
    expect((posts[0]!.body as { content: { media: unknown } }).content.media).toMatchObject({
      altText: "A test picture",
    });
    expect(
      (posts[1]!.body as { content: { multiImage: { images: unknown[] } } }).content.multiImage.images,
    ).toHaveLength(2);
    expect(await control.posted({ service: "linkedin" })).toHaveLength(2);
  });

  it("uploads a video in parts, finalizes with the ETags and waits until it is available", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "clip", media: [videoMedia("clip.mp4", 5 * 1024 * 1024)] },
      "a-5",
    );
    const reqs = await control.requests({ service: "linkedin" });
    expect(reqs.filter((r) => r.method === "PUT")).toHaveLength(2);
    expect(
      reqs.filter((r) => r.path.startsWith("/rest/videos/") && r.method === "GET").length,
    ).toBeGreaterThanOrEqual(2);
    expect(await control.posted({ service: "linkedin" })).toHaveLength(1);
  });

  it("finds recent posts by author", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 1000);
    const made = await c.adapter.publish(c.credentials, c.target, text("find me"), "a-6");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toEqual([made.remoteId]);
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
  });

  it("company page metrics and followers use LinkedIn's names; member posts give likes and comments", async () => {
    const { c } = fixture();
    const org = (await c.adapter.listTargets(c.credentials)).find((t) => t.kind === "company_page")!;
    const orgTarget = { externalId: org.externalId };
    const orgPost = await c.adapter.publish(org.credentials, orgTarget, text("page post"), "a-7");
    const [stat] = await c.adapter.metrics(org.credentials, orgTarget, [orgPost.remoteId]);
    expect(Object.keys(stat!.metrics)).toEqual(
      expect.arrayContaining(["impressionCount", "clickCount", "likeCount"]),
    );
    expect(await c.adapter.followers(org.credentials, orgTarget)).toBeGreaterThan(0);
    const mine = await c.adapter.publish(c.credentials, c.target, text("my post"), "a-8");
    const [own] = await c.adapter.metrics(c.credentials, c.target, [mine.remoteId]);
    expect(Object.keys(own!.metrics)).toEqual(["totalLikes", "totalFirstLevelComments"]);
    expect(await c.adapter.followers(c.credentials, c.target)).toBeNull();
  });

  it("revokes the token", async () => {
    const { c } = fixture();
    expect(await c.adapter.revoke(c.credentials)).toBe("revoked");
  });

  removeContract("linkedin", fixture, () => text("remove me"));
  errorClassContract("linkedin", fixture, () => text("error case"));
  commentContract("linkedin", fixture, () => text("error case"));
});
