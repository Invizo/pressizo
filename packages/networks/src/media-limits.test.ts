import { describe, expect, it } from "vitest";
import { NETWORK_IDS, OFFERED_NETWORK_IDS } from "./media-limits";

describe("networks on offer", () => {
  it("leaves Bluesky and Threads out of the offered list and keeps them as networks", () => {
    expect(OFFERED_NETWORK_IDS).toEqual(["x", "linkedin", "facebook", "instagram", "youtube"]);
    expect(NETWORK_IDS).toEqual(expect.arrayContaining(["bluesky", "threads"]));
  });
});
