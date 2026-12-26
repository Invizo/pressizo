import { describe, expect, it } from "vitest";
import { siteHost } from "../site/profile";
import { REGISTRY_SITE, SINGLE_SITE } from "../testing/site";
import { parseTags, searchPreview, truncateForSearch } from "./seo";

describe("search preview", () => {
  it("keeps a short description whole", () => {
    expect(truncateForSearch("Short text.", 160)).toBe("Short text.");
  });
  it("cuts a long description at a word, at most 160 characters, with three dots", () => {
    const long = "word ".repeat(60);
    const cut = truncateForSearch(long, 160);
    expect(cut.length).toBeLessThanOrEqual(160);
    expect(cut.endsWith("...")).toBe(true);
    expect(cut).not.toMatch(/\bwor\.\.\.$/);
  });
  it("follows an edit to the description", () => {
    const a = searchPreview({
      site: SINGLE_SITE,
      app: "blog",
      slug: "sync",
      title: "T",
      description: "First text.",
    });
    const b = searchPreview({
      site: SINGLE_SITE,
      app: "blog",
      slug: "sync",
      title: "T",
      description: "Second text. ".repeat(30),
    });
    expect(a.description).toBe("First text.");
    expect(b.description.endsWith("...")).toBe(true);
    expect(b.description.length).toBeLessThanOrEqual(160);
  });
  it("shows the real address of the post and cuts a long title at 60", () => {
    const p = searchPreview({
      site: REGISTRY_SITE,
      app: "gridora",
      slug: "sync-stock",
      title: "A title ".repeat(12),
      description: "d",
    });
    expect(p.url).toBe(`${REGISTRY_SITE.siteUrl}/gridora/blog/sync-stock/`);
    expect(p.address).toBe(`${siteHost(REGISTRY_SITE)} › gridora › blog › sync-stock`);
    expect(p.title.length).toBeLessThanOrEqual(60);
  });
  it("shows the address another site gives the post, also when the site is not at the root", () => {
    const at = (siteUrl: string) =>
      searchPreview({
        site: { ...SINGLE_SITE, siteUrl },
        app: "blog",
        slug: "hello",
        title: "T",
        description: "",
      });
    expect(at("https://blog.example.com")).toMatchObject({
      url: "https://blog.example.com/posts/hello/",
      address: "blog.example.com › posts › hello",
    });
    expect(at("https://example.com/garden").address).toBe("example.com › garden › posts › hello");
  });
  it("parses tags", () => {
    expect(parseTags(" stock, Sync ,,stock, ")).toEqual(["stock", "Sync"]);
  });
});
