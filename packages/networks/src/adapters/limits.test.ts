import { describe, expect, it } from "vitest";
import { MEDIA_LIMITS, NETWORK_IDS } from "../media-limits";
import { graphemeLength, threadsLength, xLength } from "./counting";
import { NETWORK_LIMITS } from "./limits";
import { AuthRevokedError, PermanentError, TemporaryError, classify, parseRetryAfter } from "./errors";

const NOW = new Date("2026-12-21T10:00:00Z");

describe("character counting", () => {
  it("X: a 313 character text is over the 280 limit", () => {
    const text = "a".repeat(313);
    expect(NETWORK_LIMITS.x.text.count(text)).toBe(313);
    expect(NETWORK_LIMITS.x.text.count(text)).toBeGreaterThan(NETWORK_LIMITS.x.text.max);
  });
  it("X: 250 characters plus a 60 character link count 274", () => {
    const link = "https://example.com/" + "p".repeat(40);
    expect(link.length).toBe(60);
    expect(xLength("a".repeat(250), link)).toBe(274);
  });
  it("X: a link already in the text counts 23, and emoji and CJK count 2", () => {
    expect(xLength(`read ${"https://example.com/" + "x".repeat(80)}`)).toBe(5 + 23);
    expect(xLength("\u{1F600}")).toBe(2);
    expect(xLength("日本")).toBe(4);
    expect(xLength("é")).toBe(1);
  });
  it("Bluesky: an emoji family counts as one grapheme, a combined flag as one", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
    expect(graphemeLength(family)).toBe(1);
    expect(graphemeLength("e\u0301")).toBe(1);
    expect(graphemeLength("\u{1F1E9}\u{1F1EA}")).toBe(1);
    expect(NETWORK_LIMITS.bluesky.text.count("a".repeat(299) + family)).toBe(300);
  });
  it("Bluesky: a 301 grapheme text is over the limit", () => {
    expect(NETWORK_LIMITS.bluesky.text.count("b".repeat(301))).toBeGreaterThan(300);
  });
  it("Threads: an emoji counts as its UTF-8 bytes", () => {
    expect(threadsLength("\u{1F600}")).toBe(4);
    expect(threadsLength("abc")).toBe(3);
  });
  it("limits match the spec table", () => {
    const max = (n: (typeof NETWORK_IDS)[number]) => NETWORK_LIMITS[n].text.max;
    expect([
      max("x"),
      max("linkedin"),
      max("bluesky"),
      max("threads"),
      max("facebook"),
      max("instagram"),
    ]).toEqual([280, 3000, 300, 500, 63206, 2200]);
    expect(NETWORK_LIMITS.youtube.title?.max).toBe(100);
    expect(NETWORK_LIMITS.youtube.description?.max).toBe(5000);
  });
  it("every adapter exposes the shared media table", () => {
    for (const id of NETWORK_IDS) expect(NETWORK_LIMITS[id].media).toBe(MEDIA_LIMITS[id]);
  });
});

describe("media table, checked against each network's docs on 2026-12-21", () => {
  it("X video is 512 MB and 20 minutes (docs.x.com media upload, tweet_video)", () => {
    expect(MEDIA_LIMITS.x.video).toMatchObject({ maxBytes: 512 * 1024 * 1024, maxSeconds: 1200 });
  });
  it("Instagram takes up to 20 items in a carousel (content publishing reference)", () => {
    expect(MEDIA_LIMITS.instagram.maxFiles).toBe(20);
  });
  it("Facebook video through the Page /videos upload is under 1 GB and 20 minutes", () => {
    expect(MEDIA_LIMITS.facebook.video).toMatchObject({ maxBytes: 1024 * 1024 * 1024, maxSeconds: 1200 });
  });
  it("LinkedIn video is 3 seconds to 30 minutes and up to 500 MB (Videos API)", () => {
    expect(MEDIA_LIMITS.linkedin.video).toMatchObject({
      minSeconds: 3,
      maxSeconds: 1800,
      maxBytes: 500 * 1024 * 1024,
    });
  });
});

describe("error classes", () => {
  const facts = (o: Partial<Parameters<typeof classify>[0]>) => ({
    status: 400,
    code: "",
    message: "",
    retryAfterSeconds: null,
    resetAt: null,
    ...o,
  });
  it("429 is temporary and carries retry-after", () => {
    const e = classify(facts({ status: 429, retryAfterSeconds: 60 }), "X", NOW);
    expect(e).toBeInstanceOf(TemporaryError);
    expect((e as TemporaryError).retryAfterSeconds).toBe(60);
  });
  it("X reset time becomes retry-after", () => {
    const e = classify(facts({ status: 429, resetAt: NOW.getTime() / 1000 + 90 }), "X", NOW);
    expect((e as TemporaryError).retryAfterSeconds).toBe(90);
  });
  it("5xx and unreachable are temporary", () => {
    expect(classify(facts({ status: 503 }), "X", NOW)).toBeInstanceOf(TemporaryError);
    expect(classify(facts({ status: 0 }), "X", NOW)).toBeInstanceOf(TemporaryError);
  });
  it("401, Graph 190 and Bluesky ExpiredToken are authRevoked", () => {
    expect(classify(facts({ status: 401 }), "X", NOW)).toBeInstanceOf(AuthRevokedError);
    expect(classify(facts({ status: 400, code: "190" }), "Facebook", NOW)).toBeInstanceOf(AuthRevokedError);
    expect(classify(facts({ status: 400, code: "ExpiredToken" }), "Bluesky", NOW)).toBeInstanceOf(
      AuthRevokedError,
    );
  });
  it("duplicates, forbidden and bad requests are permanent", () => {
    expect(classify(facts({ status: 403, message: "duplicate content" }), "X", NOW)).toMatchObject({
      reason: "duplicate",
    });
    expect(classify(facts({ status: 403 }), "X", NOW)).toBeInstanceOf(PermanentError);
    expect(classify(facts({ status: 400 }), "X", NOW)).toBeInstanceOf(PermanentError);
  });
  it("YouTube quotaExceeded is permanent for the day", () => {
    const e = classify(facts({ status: 403, code: "quotaExceeded" }), "YouTube", NOW);
    expect(e).toMatchObject({ kind: "permanent", reason: "quota" });
    expect(e.message).toContain("tomorrow");
  });
  it("Graph rate limit codes are temporary even when sent with status 400", () => {
    expect(classify(facts({ status: 400, code: "613" }), "Facebook", NOW)).toBeInstanceOf(TemporaryError);
  });
  it("parses retry-after seconds and dates", () => {
    expect(parseRetryAfter("30", NOW)).toBe(30);
    expect(parseRetryAfter("Mon, 21 Dec 2026 10:01:00 GMT", NOW)).toBe(60);
    expect(parseRetryAfter(null, NOW)).toBeNull();
  });
});
