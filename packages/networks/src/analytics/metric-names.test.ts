import { describe, expect, it } from "vitest";
import { NETWORK_IDS } from "../media-limits";
import { notProvidedBy, providesImpressions, readMetrics } from "./metric-names";

describe("reading each network's own metric names", () => {
  it("keeps X's names and sums its reactions without counting impressions", () => {
    const r = readMetrics("x", {
      values: { impression_count: 900, like_count: 10, reply_count: 2, retweet_count: 3 },
    });
    expect(r.impressions).toBe(900);
    expect(r.engagement).toBe(15);
    expect(r.rows.map((x) => x.key)).toEqual([
      "impression_count",
      "like_count",
      "reply_count",
      "retweet_count",
    ]);
  });

  it("has no impressions for Bluesky: null, not zero, and the words say so", () => {
    const r = readMetrics("bluesky", { values: { likeCount: 4, repostCount: 1 } });
    expect(r.impressions).toBeNull();
    expect(r.engagement).toBe(5);
    expect(providesImpressions("bluesky")).toBe(false);
    expect(notProvidedBy("bluesky")).toBe("Not provided by Bluesky");
  });

  it("shows an unknown name under its own name and leaves it out of the sums", () => {
    const r = readMetrics("x", { values: { like_count: 1, some_new_metric: 99 } });
    expect(r.rows.find((x) => x.key === "some_new_metric")).toMatchObject({
      label: "some_new_metric",
      value: 99,
    });
    expect(r.engagement).toBe(1);
  });

  it("reports no engagement (null) when a network answered without numbers", () => {
    const r = readMetrics("linkedin", {
      values: {},
      unavailable: "LinkedIn does not share numbers for personal posts with this app",
    });
    expect(r.engagement).toBeNull();
    expect(r.unavailable).toMatch(/personal posts/);
  });

  it("covers every network", () => {
    for (const n of NETWORK_IDS) expect(() => readMetrics(n, { values: {} })).not.toThrow();
  });
});
