import { describe, expect, it } from "vitest";
import { checkMediaForNetwork, checkMediaForNetworks, formatDuration, type MediaFacts } from "./media-check";
import { NETWORK_IDS } from "./media-limits";

const photo = (over: Partial<MediaFacts> = {}): MediaFacts => ({
  name: "launch.jpg",
  mimeType: "image/jpeg",
  sizeBytes: 400_000,
  width: 1600,
  height: 900,
  durationSeconds: null,
  ...over,
});
const video = (seconds: number, over: Partial<MediaFacts> = {}): MediaFacts => ({
  name: "demo.mp4",
  mimeType: "video/mp4",
  sizeBytes: 30 * 1024 * 1024,
  width: 1920,
  height: 1080,
  durationSeconds: seconds,
  ...over,
});

describe("video length", () => {
  it("names Bluesky and its 3 minute limit for a 4 minute video, and leaves the other networks alone", () => {
    const result = checkMediaForNetworks(["x", "linkedin", "bluesky", "facebook", "threads"], [video(240)]);
    expect(result.bluesky).toEqual([
      expect.objectContaining({
        network: "bluesky",
        code: "video_too_long",
        file: "demo.mp4",
        limit: "3 minutes",
        message: "Bluesky allows videos up to 3 minutes. demo.mp4 is 4 minutes.",
      }),
    ]);
    // X allows 20 minutes (docs.x.com media upload), Threads 5.
    expect(result.x).toEqual([]);
    expect(result.linkedin).toEqual([]);
    expect(result.facebook).toEqual([]);
    expect(result.threads).toEqual([]);
  });

  it("flags a video under the minimum and one whose length cannot be read", () => {
    expect(checkMediaForNetwork("linkedin", [video(2)])[0]).toMatchObject({ code: "video_too_short" });
    expect(checkMediaForNetwork("x", [video(5, { durationSeconds: null })])[0]).toMatchObject({
      code: "video_length_unknown",
    });
  });
});

describe("other limits, each naming network and limit", () => {
  it("size: Bluesky images are at most 1,000,000 bytes", () => {
    const [issue] = checkMediaForNetwork("bluesky", [photo({ sizeBytes: 2 * 1024 * 1024 })]);
    expect(issue).toMatchObject({ code: "file_too_large" });
    expect(issue!.message).toBe("Bluesky allows images up to 976 KB. launch.jpg is 2 MB.");
  });
  it("type: Instagram takes JPEG images only", () => {
    const [issue] = checkMediaForNetwork("instagram", [photo({ name: "a.png", mimeType: "image/png" })]);
    expect(issue).toMatchObject({ code: "wrong_type" });
    expect(issue!.message).toContain("Instagram");
    expect(issue!.message).toContain("JPEG");
  });
  it("type: SVG is not accepted by any network", () => {
    for (const id of NETWORK_IDS) {
      expect(
        checkMediaForNetwork(id, [photo({ name: "logo.svg", mimeType: "image/svg+xml" })]).length,
      ).toBeGreaterThan(0);
    }
  });
  it("aspect ratio: a tall photo does not fit Instagram", () => {
    const [issue] = checkMediaForNetwork("instagram", [photo({ width: 1000, height: 2000 })]);
    expect(issue).toMatchObject({ code: "aspect_ratio" });
    expect(issue!.message).toContain("4:5 to 1.91:1");
  });
  it("dimensions: Threads scales a narrow image up, so it is accepted (docs: min width 320, scaled up)", () => {
    expect(checkMediaForNetwork("threads", [photo({ width: 200, height: 200 })])).toEqual([]);
  });
  it("count: X takes four images, not five", () => {
    expect(
      checkMediaForNetwork(
        "x",
        Array.from({ length: 5 }, () => photo()),
      )[0],
    ).toMatchObject({
      code: "too_many_files",
      message: "X allows up to 4 images in one post. This post has 5.",
    });
  });
  it("mixed: X does not take an image together with a video", () => {
    expect(checkMediaForNetwork("x", [photo(), video(20)])[0]).toMatchObject({ code: "mixed_media" });
    expect(checkMediaForNetwork("instagram", [photo(), video(20)])).toEqual([]);
  });
  it("kind: YouTube takes a video only", () => {
    expect(checkMediaForNetwork("youtube", [photo()])[0]).toMatchObject({
      code: "kind_not_supported",
      message: expect.stringContaining("YouTube"),
    });
    expect(checkMediaForNetwork("youtube", [video(600)])).toEqual([]);
  });
  it("required: Instagram and YouTube need a file", () => {
    expect(checkMediaForNetwork("instagram", [])[0]).toMatchObject({ code: "media_required" });
    expect(checkMediaForNetwork("x", [])).toEqual([]);
  });
  it("a fitting set passes everywhere it should", () => {
    expect(checkMediaForNetwork("x", [photo(), photo()])).toEqual([]);
    expect(checkMediaForNetwork("facebook", [photo()])).toEqual([]);
  });
});

describe("formatDuration", () => {
  it.each([
    [45, "45 seconds"],
    [60, "1 minute"],
    [140, "2 minutes 20 seconds"],
    [3600, "1 hour"],
    [5400, "1 hour 30 minutes"],
  ])("%s", (s, text) => {
    expect(formatDuration(s)).toBe(text);
  });
});
