import { describe, expect, it } from "vitest";
import { AI_LIMITS, PLAN_INSTRUCTION } from "@studio/core/ai/instructions";
import { NETWORK_LIMITS, textLimit } from "@studio/networks/adapters/limits";
import type { NetworkId } from "@studio/networks/media-limits";
import {
  draftRequest,
  draftTargets,
  suggestionText,
  ideaListRequest,
  skillsFor,
  type DraftIdea,
} from "./draft-model";

const idea: DraftIdea = {
  text: "Count stock before a sale",
  kind: "both",
  appSlug: "gridora",
  appName: "Gridora",
  topics: ["tips", "stock"],
  postId: null,
  socialPostId: null,
};
const can = { blog: true, social: true };

describe("draftTargets: what AI may draft from an idea", () => {
  it("offers what the idea is for, what the member may write, and what is not made yet", () => {
    expect(draftTargets(idea, can)).toEqual(["blog_post", "social_post"]);
    expect(draftTargets({ ...idea, kind: "blog" }, can)).toEqual(["blog_post"]);
    expect(draftTargets({ ...idea, kind: "social" }, can)).toEqual(["social_post"]);
    expect(draftTargets(idea, { blog: true, social: false })).toEqual(["blog_post"]);
    expect(draftTargets({ ...idea, postId: "p" }, can)).toEqual(["social_post"]);
    expect(draftTargets({ ...idea, postId: "p", socialPostId: "s" }, can)).toEqual([]);
  });

  it("leaves the blog out while the idea has no app", () => {
    expect(draftTargets({ ...idea, appSlug: null }, can)).toEqual(["social_post"]);
  });
});

describe("skillsFor", () => {
  const skill = (id: string, kind: "blog" | "social" | "both", appSlug: string | null = null) => ({
    id,
    name: id,
    instructions: "x",
    kind,
    appSlug,
  });
  const all = [
    skill("b", "blog"),
    skill("s", "social"),
    skill("any", "both"),
    skill("other", "both", "stackly"),
  ];

  it("lists skills for this kind of post and this app", () => {
    expect(skillsFor(all, "blog", "gridora").map((s) => s.id)).toEqual(["b", "any"]);
    expect(skillsFor(all, "social", "stackly").map((s) => s.id)).toEqual(["s", "any", "other"]);
    expect(skillsFor(all, "both", null).map((s) => s.id)).toEqual(["b", "s", "any"]);
  });
});

describe("draftRequest: what is shown is what is sent", () => {
  it("sends the idea with its app and topics, the skill and the person's own words", () => {
    const { body, shown } = draftRequest({
      idea,
      target: "blog_post",
      skill: "Short sentences.",
      instruction: "Mention labels",
    });
    expect(body).toEqual({
      action: "blog_post",
      app: "gridora",
      text: "Count stock before a sale\n\nApp: Gridora\nTopics: tips, stock",
      skill: "Short sentences.",
      instruction: "Mention labels",
    });
    expect(shown.text).toBe(body.text);
    expect(shown.instruction).toBe(
      `${PLAN_INSTRUCTION.blog_post}\n\nFollow this writing skill:\nShort sentences.\n\nThe person's instruction: Mention labels`,
    );
  });

  it("asks for a text that fits the tightest chosen network", () => {
    const { body, shown } = draftRequest({ idea, target: "social_post", networks: ["linkedin", "x"] });
    expect(textLimit(["linkedin", "x"])).toBe(280);
    expect(body.maxChars).toBe(280);
    expect(shown.instruction).toContain("at most 280 characters");
    expect(textLimit([])).toBeUndefined();
  });

  it.each(Object.keys(NETWORK_LIMITS) as NetworkId[])("asks for a length the Studio accepts for %s", (n) => {
    const { body } = draftRequest({ idea, target: "social_post", networks: [n] });
    expect(body.maxChars).toBeLessThanOrEqual(AI_LIMITS.maxCharsCeiling);
  });

  it("asks for an outline without a length, and leaves an earlier outline out", () => {
    const kept = { ...idea, text: "Count stock before a sale\n\n**Outline**\n\n- **Old**: gone" };
    const { body, shown } = draftRequest({
      idea: kept,
      target: "social_post",
      outline: true,
      networks: ["x"],
    });
    expect(body.action).toBe("social_outline");
    expect(body.maxChars).toBeUndefined();
    expect(body.text).toBe("Count stock before a sale\n\nApp: Gridora\nTopics: tips, stock");
    expect(shown.instruction).toBe(PLAN_INSTRUCTION.social_outline);
    expect(draftRequest({ idea, target: "blog_post", outline: true }).body.action).toBe("blog_outline");
  });

  it("sends the outline the person corrected with the idea", () => {
    const { body } = draftRequest({
      idea,
      target: "blog_post",
      points: [{ heading: "Why it matters", note: "A sale empties shelves." }],
    });
    expect(body.action).toBe("blog_post");
    expect(body.text).toBe(
      "Count stock before a sale\n\n**Outline**\n\n- **Why it matters**: A sale empties shelves.\n\nApp: Gridora\nTopics: tips, stock",
    );
  });
});

describe("ideaListRequest", () => {
  it("sends the theme with the app and what the ideas are for", () => {
    const { body, shown } = ideaListRequest({
      theme: " stock counts ",
      kind: "blog",
      app: { slug: "gridora", name: "Gridora" },
    });
    expect(body).toEqual({
      action: "idea_list",
      app: "gridora",
      text: "stock counts\n\nApp: Gridora\nWrite them as: Blog post",
    });
    expect(shown.instruction).toBe(PLAN_INSTRUCTION.idea_list);
  });

  it("leaves the app out when there is none", () => {
    expect(ideaListRequest({ theme: "stock", kind: "both", app: null }).body.text).toBe(
      "stock\n\nWrite them as: Blog and social post",
    );
  });
});

describe("suggestionText: an answer as a new idea", () => {
  it("puts the sentence under the title", () => {
    expect(suggestionText({ title: "Count first", note: "What to count." })).toBe(
      "Count first\n\nWhat to count.",
    );
    expect(suggestionText({ title: "Count first", note: "" })).toBe("Count first");
  });
});
