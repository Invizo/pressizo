import type { PostFields } from "@studio/core/blog/draft";
import { describe, expect, it } from "vitest";
import {
  categoryOn,
  firstOn,
  linkOf,
  withFreeAddresses,
  withMain,
  withoutSite,
  withSite,
  withTitle,
} from "./post-websites";

const fields: PostFields = {
  title: "Sync stock",
  slug: "sync-stock",
  description: "",
  date: "2027-01-10",
  cover: "",
  coverAlt: "",
  seoTitle: "",
  canonicalUrl: "",
  focusKeyword: "",
  schemaMarkup: "",
  showContents: false,
  category: "News",
  tags: ["stock", "shop-only"],
  sites: [],
};
const notes = { slug: "notes", name: "Notes", categories: ["News", "Ideas"], tags: ["stock"] };
const both = withSite(fields, firstOn(fields, notes));

describe("the websites of a post in the editor", () => {
  it("starts another website with the address, the date and the words it has too", () => {
    expect(firstOn(fields, notes)).toEqual({
      app: "notes",
      slug: "sync-stock",
      category: "News",
      tags: ["stock"],
      date: "2027-01-10",
    });
    expect(firstOn(fields, { ...notes, categories: ["Ideas"], tags: [] })).toMatchObject({
      category: "",
      tags: [],
    });
    expect(withoutSite(both, "notes")).toEqual(fields);
  });

  it("swaps two websites, each with what is its own", () => {
    const post = withSite(both, { ...both.sites[0]!, slug: "on-notes", category: "Ideas" });
    const swapped = withMain(post, "shop", "notes");
    expect(swapped).toMatchObject({ slug: "on-notes", category: "Ideas", tags: ["stock"] });
    expect(swapped.sites).toEqual([
      { app: "shop", slug: "sync-stock", category: "News", tags: ["stock", "shop-only"], date: "2027-01-10" },
    ]);
    expect(withMain(swapped, "notes", "shop")).toEqual(post);
    expect(withMain(fields, "shop", "notes")).toBe(fields);
  });

  it("lets only the addresses that came from the title follow it", () => {
    const own = withSite(both, { ...both.sites[0]!, slug: "written-by-hand" });
    expect(withTitle(both, "Move stock", "move-stock")).toMatchObject({
      title: "Move stock",
      slug: "move-stock",
      sites: [{ slug: "move-stock" }],
    });
    expect(withTitle(own, "Move stock", "move-stock").sites[0]!.slug).toBe("written-by-hand");
  });

  it("replaces a taken address on the website where it is taken, and only there", () => {
    const taken = { code: "slug_taken", field: "slug", message: "", suggestion: "sync-stock-2" } as const;
    expect(withFreeAddresses(both, both, [{ ...taken, app: "notes" }])).toMatchObject({
      slug: "sync-stock",
      sites: [{ slug: "sync-stock-2" }],
    });
    expect(withFreeAddresses(both, both, [taken])).toMatchObject({
      slug: "sync-stock-2",
      sites: [{ slug: "sync-stock" }],
    });
    expect(withFreeAddresses(both, both, [{ ...taken, app: "elsewhere" }])).toBe(both);
    const typed = { ...both, slug: "mine" };
    expect(withFreeAddresses(typed, typed, [taken])).toBe(typed);
  });
});

describe("what another main website means for a post", () => {
  it("keeps a category that website has too, and otherwise takes the one the post had there", () => {
    expect(categoryOn(notes, "News")).toBe("News");
    expect(categoryOn(notes, "Shoes", "Ideas")).toBe("Ideas");
    expect(categoryOn(notes, "Shoes")).toBe("");
    expect(categoryOn(undefined, "Shoes")).toBe("Shoes");
  });

  it("names the whole link only when the address of the site is known", () => {
    const postUrl = "/{app}/{slug}/";
    expect(linkOf({ siteUrl: "https://example.com", postUrl }, "notes", "one")).toBe(
      "https://example.com/notes/one/",
    );
    expect(linkOf({ siteUrl: "", postUrl }, "notes", "one")).toBe(".../one");
  });
});
