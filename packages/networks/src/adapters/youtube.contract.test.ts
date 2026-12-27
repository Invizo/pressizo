import { describe, expect, it } from "vitest";
import { commentContract, errorClassContract, removeContract, useAdapterFixture } from "./contract-suite";
import { PermanentError } from "./errors";
import { imageMedia, videoMedia } from "./testing";
import { titleFor } from "./youtube";

const fixture = useAdapterFixture("youtube");
const video = (over = {}) => ({ text: "A title\nand a longer description", media: [videoMedia()], ...over });

describe("YouTube adapter against the mock", () => {
  it("connects with a refresh token and finds the channel", async () => {
    const { c } = fixture();
    expect(c.target.externalId).toBe("UCmockchannel0000000001");
    const next = await c.adapter.refresh(c.credentials);
    expect(next.accessToken).not.toBe(c.credentials.accessToken);
  });

  it("takes the title from the first line, cut to 100 characters", () => {
    expect(titleFor({ text: "First line\nrest", media: [] })).toBe("First line");
    expect(titleFor({ text: "x".repeat(150), media: [] })).toHaveLength(100);
    expect(titleFor({ text: "ignored", title: "Given", media: [] })).toBe("Given");
  });

  it("uploads through a resumable session with an explicit privacy status", async () => {
    const { c, control } = fixture();
    const r = await c.adapter.publish(c.credentials, c.target, video(), "y-1");
    expect(r.remoteId).toMatch(/^mockVid/);
    expect(r.url).toBe(`https://www.youtube.com/watch?v=${r.remoteId}`);
    const posted = (await control.posted({ service: "youtube" }))[0]!;
    expect(posted).toMatchObject({
      text: "A title",
      extra: { privacyStatus: "private", description: "A title\nand a longer description" },
    });
    const start = (await control.requests({ service: "youtube" })).find(
      (x) => x.path === "/upload/youtube/v3/videos",
    )!;
    expect(start.query).toMatchObject({ uploadType: "resumable" });
    expect(start.body).toMatchObject({
      status: { privacyStatus: "private", selfDeclaredMadeForKids: false },
    });
  });

  it("sends a public video when the composer asked for it", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      video({ privacy: "public", title: "Chosen title" }),
      "y-2",
    );
    expect((await control.posted({ service: "youtube" }))[0]).toMatchObject({
      text: "Chosen title",
      extra: { privacyStatus: "public" },
    });
  });

  it("a large file goes up in chunks and continues from the Range the network reports", async () => {
    const { c, control } = fixture();
    await c.adapter.publish(
      c.credentials,
      c.target,
      { text: "Big", media: [videoMedia("big.mp4", 9 * 1024 * 1024)] },
      "y-3",
    );
    const puts = (await control.requests({ service: "youtube" })).filter((x) => x.method === "PUT");
    expect(puts).toHaveLength(2);
    expect((await control.posted({ service: "youtube" }))[0]!.extra.bytes).toBe(9 * 1024 * 1024);
  });

  it("refuses a post without a video or without a title before calling the network", async () => {
    const { c, control } = fixture();
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "pic", media: [imageMedia()] }, "y-4"),
    ).rejects.toBeInstanceOf(PermanentError);
    await expect(
      c.adapter.publish(c.credentials, c.target, { text: "", media: [videoMedia()] }, "y-5"),
    ).rejects.toBeInstanceOf(PermanentError);
    expect(await control.requests({ service: "youtube" })).toSatisfy((r: unknown[]) =>
      r.every((x) => !(x as { path: string }).path.includes("/upload/")),
    );
  });

  it("quota used up is permanent for the day, in words", async () => {
    const { c, control } = fixture();
    await control.fail({ service: "youtube", status: 403, times: 1 });
    const error = await c.adapter.publish(c.credentials, c.target, video(), "y-6").catch((e) => e);
    expect(error).toMatchObject({ kind: "permanent", reason: "quota" });
    expect(error.message).toContain("tomorrow");
    expect(await control.posted({ service: "youtube" })).toHaveLength(0);
  });

  it("finds recent uploads, reads statistics as numbers and the subscriber count", async () => {
    const { c } = fixture();
    const before = new Date(Date.now() - 2000);
    const made = await c.adapter.publish(c.credentials, c.target, video(), "y-7");
    const found = await c.adapter.findRecent(c.credentials, c.target, before);
    expect(found.map((p) => p.remoteId)).toEqual([made.remoteId]);
    expect(await c.adapter.findRecent(c.credentials, c.target, new Date(Date.now() + 60_000))).toEqual([]);
    const [snap, missing] = await c.adapter.metrics(c.credentials, c.target, [made.remoteId, "nope"]);
    expect(Object.keys(snap!.metrics)).toEqual(
      expect.arrayContaining(["viewCount", "likeCount", "commentCount"]),
    );
    expect(typeof snap!.metrics.viewCount).toBe("number");
    expect(missing!.unavailable).toBeTruthy();
    expect(await c.adapter.followers(c.credentials, c.target)).toBe(250);
  });

  it("revokes both tokens", async () => {
    const { c } = fixture();
    expect(await c.adapter.revoke(c.credentials)).toBe("revoked");
  });

  removeContract("youtube", fixture, () => video({ text: "remove me" }));
  errorClassContract("youtube", fixture, () => video({ text: "error case" }));
  commentContract("youtube", fixture, () => video({ text: "error case" }));
});
