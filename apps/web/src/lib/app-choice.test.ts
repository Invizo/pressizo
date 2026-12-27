import { describe, expect, it } from "vitest";
import { appToShow } from "./app-choice";
import { blogText } from "./blog-text";

const MINE = [{ slug: "paper-boat" }, { slug: "tin-kite" }];

describe("the app a page shows", () => {
  it("is the one in the address, before the remembered one", () => {
    expect(appToShow("tin-kite", "paper-boat", MINE)).toBe("tin-kite");
    expect(appToShow(undefined, "paper-boat", MINE)).toBe("paper-boat");
    expect(appToShow("", undefined, MINE)).toBe("");
  });

  it("is every app when the remembered one was removed or is not the member's", () => {
    expect(appToShow(null, "gone", MINE)).toBe("");
  });

  it("does not take anything but a short name from the address", () => {
    expect(appToShow("../x", "paper-boat", MINE)).toBe("paper-boat");
  });
});

describe("the websites of a post in a list", () => {
  it("names two and counts the rest, those without a name included", () => {
    expect(blogText.websites(["Paper Boat"], 0)).toBe("Paper Boat");
    expect(blogText.websites(["Paper Boat", "Tin Kite"], 0)).toBe("Paper Boat, Tin Kite");
    expect(blogText.websites(["Paper Boat"], 1)).toBe("Paper Boat and 1 more");
    expect(blogText.websites(["Paper Boat", "Tin Kite", "Empty Shelf"], 2)).toBe(
      "Paper Boat, Tin Kite and 3 more",
    );
  });
});
