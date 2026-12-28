import { describe, expect, it } from "vitest";
import {
  bodyOf,
  isEmpty,
  isWorthKeeping,
  linkIsBad,
  linkOf,
  moved,
  withFiles,
  withoutFile,
  withText,
  type Draft,
} from "./draft";

const draft = (over: Partial<Draft> = {}): Draft => ({
  accountIds: [],
  mainText: "",
  link: null,
  firstComment: null,
  shortLinks: false,
  mediaIds: [],
  variants: {},
  startedFrom: {},
  ...over,
});

describe("a draft in the page", () => {
  it("is empty without words and files, and worth storing with a link or a comment", () => {
    expect(isEmpty(draft({ accountIds: ["a"], variants: { youtube: { privacy: "public" } } }))).toBe(true);
    expect(isWorthKeeping(draft({ accountIds: ["a"] }))).toBe(false);
    expect(isEmpty(draft({ mediaIds: ["m"] }))).toBe(false);
    expect(isEmpty(draft({ variants: { x: { text: "Only here" } } }))).toBe(false);
    expect(isWorthKeeping(draft({ link: "https://example.com" }))).toBe(true);
    expect(isWorthKeeping(draft({ firstComment: "Hi" }))).toBe(true);
  });

  it("stores a link only once it is one", () => {
    const typing = draft({ mainText: "Hi", link: "htt" });
    expect([linkOf(typing), linkIsBad(typing), bodyOf(typing, true).link]).toEqual(["", true, null]);
    expect(linkIsBad(draft({ link: " " }))).toBe(false);
  });

  it("keeps a network's own words, and drops them when they are the shared ones again", () => {
    const own = withText(draft({ mainText: "Shared" }), "x", "Mine");
    expect([own.variants.x, own.startedFrom.x]).toEqual([{ text: "Mine" }, "Shared"]);
    const back = withText(own, "x", "Shared");
    expect([back.variants.x, back.startedFrom.x]).toEqual([{}, undefined]);
  });

  it("forgets a removed file also where a network left it out", () => {
    const d = draft({ mediaIds: ["a", "b"], variants: { x: { text: "t", leaveOut: ["a"] } } });
    expect(withoutFile(d, "a")).toMatchObject({ mediaIds: ["b"], variants: { x: { text: "t" } } });
    expect(withoutFile(d, "a").variants.x).not.toHaveProperty("leaveOut");
  });

  it("takes the files in a new order, each once, and forgets the ones that are gone", () => {
    const d = draft({ mediaIds: ["a", "b", "c"], variants: { x: { leaveOut: ["a", "b"] } } });
    expect(withFiles(d, ["c", "b"])).toMatchObject({
      mediaIds: ["c", "b"],
      variants: { x: { leaveOut: ["b"] } },
    });
  });

  it("moves a file inside the list and never out of it", () => {
    expect(moved(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moved(["a", "b", "c"], "a", 9)).toEqual(["b", "c", "a"]);
  });
});
