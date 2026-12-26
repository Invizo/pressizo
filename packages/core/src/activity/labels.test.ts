import { describe, expect, it } from "vitest";
import { describeAction, describeEntry } from "./labels";

describe("action labels", () => {
  it("names the spec's own example", () => {
    expect(describeAction("post.made_visible")).toBe("made a post visible");
  });
  it("shows an unknown code readable instead of hiding it", () => {
    expect(describeAction("blog.some_new_thing")).toBe("blog some new thing");
  });
  it("says what a switch was set to, for social posting and the blog", () => {
    expect(describeAction("app.social_toggled", { on: true })).toBe("turned social posting on for an app");
    expect(describeAction("app.social_toggled", { on: false })).toBe("turned social posting off for an app");
    expect(describeAction("app.blog_toggled", { on: true })).toBe("turned the blog on for an app");
    expect(describeAction("app.blog_toggled", { on: false })).toBe("turned the blog off for an app");
  });

  it("names the AI provider an entry is about, when the entry says it", () => {
    expect(describeAction("ai.connected", { provider: "DeepSeek" })).toBe(
      "connected their own AI key for DeepSeek",
    );
    expect(describeAction("ai.connected", {})).toBe("connected their own AI key");
  });
  it("keeps the neutral words for a switch without a stored value, as in the filter", () => {
    const neutral = "switched social posting on or off for an app";
    expect(describeAction("app.social_toggled")).toBe(neutral);
    expect(describeAction("app.social_toggled", {})).toBe(neutral);
    expect(describeAction("app.social_toggled", null)).toBe(neutral);
  });
  it("puts the target into the sentence of a switch and after a colon elsewhere", () => {
    const entry = { action: "app.social_toggled", details: { on: true }, targetLabel: "Gridora" };
    expect(describeEntry(entry)).toEqual({ words: "turned social posting on for", target: "Gridora" });
    expect(describeEntry({ ...entry, targetLabel: null })).toEqual({
      words: "turned social posting on for an app",
      target: null,
    });
    expect(describeEntry({ action: "post.saved", details: {}, targetLabel: "Spring" })).toEqual({
      words: "saved a post to GitHub:",
      target: "Spring",
    });
  });
  it("never contains an em dash", () => {
    for (const code of ["signin.failed", "access.refused", "x.y"])
      expect(describeAction(code)).not.toContain("\u2014");
  });
});
