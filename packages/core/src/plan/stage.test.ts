import { describe, expect, it } from "vitest";
import { postStatus, socialPostStatus } from "../db/schema";
import { ideaStage, STAGES, stageCounts } from "./stage";

describe("where an idea stands", () => {
  it("is an idea until a post is made from it", () => {
    expect(ideaStage(undefined, undefined)).toBe("idea");
  });

  it("follows the blog post", () => {
    expect(ideaStage("hidden", undefined)).toBe("drafting");
    expect(ideaStage("in_review", undefined)).toBe("drafting");
    expect(ideaStage("scheduled", undefined)).toBe("scheduled");
    expect(ideaStage("visible", undefined)).toBe("published");
    expect(ideaStage("failed", undefined)).toBe("failed");
  });

  it("follows the social post", () => {
    expect(ideaStage(undefined, "draft")).toBe("drafting");
    expect(ideaStage(undefined, "waiting_approval")).toBe("drafting");
    expect(ideaStage(undefined, "queued")).toBe("scheduled");
    expect(ideaStage(undefined, "publishing")).toBe("scheduled");
    expect(ideaStage(undefined, "published")).toBe("published");
    for (const bad of ["failed", "partly_failed", "missed"] as const)
      expect(ideaStage(undefined, bad)).toBe("failed");
  });

  it("with two posts, is the one that needs the most work", () => {
    expect(ideaStage("visible", "draft")).toBe("drafting");
    expect(ideaStage("visible", "queued")).toBe("scheduled");
    expect(ideaStage("scheduled", "missed")).toBe("failed");
    expect(ideaStage("visible", "published")).toBe("published");
  });

  it("knows every status a post can have", () => {
    for (const s of postStatus.enumValues) expect(STAGES).toContain(ideaStage(s, undefined));
    for (const s of socialPostStatus.enumValues) expect(STAGES).toContain(ideaStage(undefined, s));
  });

  it("counts them, without the ones nobody is at", () => {
    expect(stageCounts([{ stage: "idea" }, { stage: "drafting" }, { stage: "drafting" }])).toEqual([
      { stage: "drafting", count: 2 },
    ]);
    expect(stageCounts([{ stage: "failed" }, { stage: "published" }, { stage: "scheduled" }])).toEqual([
      { stage: "scheduled", count: 1 },
      { stage: "published", count: 1 },
      { stage: "failed", count: 1 },
    ]);
  });
});
