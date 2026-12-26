import { describe, expect, it } from "vitest";
import { addressFollowsTitle, addressFromTitle, slugFromTitle } from "./address";

it("makes a slug from a title", () => {
  expect(slugFromTitle("Sync stock levels")).toBe("sync-stock-levels");
  expect(slugFromTitle("  Café: Naïve  résumé!! ")).toBe("cafe-naive-resume");
  expect(slugFromTitle("日本語")).toBe("");
});

describe("the address of a post that is not on GitHub yet", () => {
  it("is made from the title, and is a plain word while the title gives nothing", () => {
    expect(addressFromTitle("Sync stock levels")).toBe("sync-stock-levels");
    expect(addressFromTitle("")).toBe("post");
    expect(addressFromTitle("日本語")).toBe("post");
  });

  it("follows the title until a member writes their own", () => {
    expect(addressFollowsTitle("sync-stock", "Sync stock")).toBe(true);
    expect(addressFollowsTitle("sync-stock-2", "Sync stock")).toBe(true);
    expect(addressFollowsTitle("post-3", "")).toBe(true);
    expect(addressFollowsTitle("", "Sync stock")).toBe(true);
    expect(addressFollowsTitle("top-10", "Top 10")).toBe(true);
    expect(addressFollowsTitle("my-own-address", "Sync stock")).toBe(false);
    expect(addressFollowsTitle("sync-stock-levels", "Sync stock")).toBe(false);
  });

  it("knows its own numbered form of a title that is cut to fit", () => {
    const title = "word ".repeat(20);
    const base = addressFromTitle(title);
    expect(addressFollowsTitle(`${base.slice(0, 60)}-2`, title)).toBe(true);
  });
});
