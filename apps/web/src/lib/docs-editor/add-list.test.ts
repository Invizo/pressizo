import { describe, expect, it } from "vitest";
import { addItems, matching } from "./add-list";

const all = addItems({ files: true, posts: true, plan: true });
const kinds = (typed: string) => matching(all, typed).map((i) => i.kind);

describe('the "/" list', () => {
  it("offers only what the member may use", () => {
    const few = addItems({ files: false, posts: false, plan: false }).map((i) => i.kind);
    expect(few).not.toContain("picture");
    expect(few).not.toContain("post");
    expect(few).not.toContain("ideas");
    expect(all.length).toBe(few.length + 3);
  });

  it("shows everything until something is typed", () => {
    expect(kinds("")).toHaveLength(all.length);
  });

  it("finds a block by its own name first, then by other words for it", () => {
    expect(kinds("head")[0]).toBe("heading");
    expect(kinds("todo")[0]).toBe("todo");
    expect(kinds("to-do")[0]).toBe("todo");
    expect(kinds("image")).toEqual(["picture"]);
    expect(kinds("callout")).toEqual(["note"]);
    expect(kinds("nothing like this")).toEqual([]);
  });
});
