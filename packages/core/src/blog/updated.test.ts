import { describe, expect, it } from "vitest";
import { updatedDate } from "./updated";

const now = new Date("2027-01-20T09:00:00Z");
const post = {
  status: "visible",
  title: "Stock",
  description: "How stock stays in step.",
  body: "Hello.\n",
  cover: null as string | null,
  coverAlt: null as string | null,
};

describe("when a published post counts as updated", () => {
  it.each([
    ["title", { title: "Stock in 2027" }],
    ["description", { description: "New words." }],
    ["text", { body: "Hello again.\n" }],
    ["cover", { cover: "/blog/shop/a-1234abcd.png" }],
    ["description of the cover", { cover: null, coverAlt: "A shelf" }],
  ])("a new %s does", (_, change) => {
    expect(updatedDate(post, { ...post, ...change }, now)).toEqual({ contentUpdatedAt: now });
  });

  it("the same content does not, whatever stands at its end", () => {
    expect(updatedDate(post, { ...post }, now)).toEqual({});
    expect(updatedDate(post, { ...post, body: "Hello.", coverAlt: "" }, now)).toEqual({});
  });

  it("a minor edit does not", () => {
    expect(updatedDate(post, { ...post, body: "Hello!" }, now, true)).toEqual({});
  });

  it.each([
    ["hidden", "hidden"],
    ["hidden", "visible"],
    ["scheduled", "visible"],
    ["visible", "hidden"],
  ])("a post that goes from %s to %s does not", (from, to) => {
    expect(updatedDate({ ...post, status: from }, { ...post, status: to, body: "New" }, now)).toEqual({});
  });
});
