import { describe, expect, it } from "vitest";
import { REGISTRY_SITE, SINGLE_SITE } from "../testing/site";
import {
  checkFields as check,
  checkImagesAgainstLibrary,
  checkSites,
  extractImages,
  mergeProblems,
  rulesFor,
  type SavedPost,
} from "./checks";
import type { PostFields } from "./draft";

const ok: PostFields = {
  title: "A post",
  slug: "a-post",
  description: "Short and fine.",
  date: "2027-01-05",
  cover: "",
  coverAlt: "",
  seoTitle: "",
  canonicalUrl: "",
  focusKeyword: "",
  schemaMarkup: "",
  showContents: false,
  tags: [],
  category: "",
  sites: [],
};

const checkFields = (fields: PostFields, body: string) => check(fields, body, rulesFor(REGISTRY_SITE, null));

describe("the rules come from the site", () => {
  const post = (body: string, over: Partial<SavedPost> = {}): SavedPost => ({
    fileSha: "a".repeat(40),
    cover: null,
    coverAlt: null,
    body,
    ...over,
  });
  const codes = (fields: Partial<PostFields>, body: string, saved: SavedPost | null, site = SINGLE_SITE) =>
    check({ ...ok, ...fields }, body, rulesFor(site, saved)).map((p) => p.code);

  it("needs no description and has no limit when the site has none", () => {
    expect(codes({ description: "" }, "", null)).toEqual([]);
    expect(codes({ description: "x".repeat(600) }, "", null)).toEqual([]);
  });
  it("names the site's own limit", () => {
    const site = { ...SINGLE_SITE, description: { required: true, max: 200 } };
    const [long] = check({ ...ok, description: "x".repeat(203) }, "", rulesFor(site, null));
    expect(long!.message).toContain("at most 200. Cut 3.");
    const [empty] = check({ ...ok, description: "" }, "", rulesFor(site, null));
    expect(empty!.message).toContain("200 characters at most");
  });
  it("says that a cover would be lost on a site without a field for it", () => {
    const site = { ...SINGLE_SITE, fields: { ...SINGLE_SITE.fields, cover: null, coverAlt: null } };
    const cover = { cover: "/images/bed.png", coverAlt: "A bed" };
    expect(codes(cover, "", null, site)).toEqual(["cover_no_field"]);
    expect(codes(cover, "", null)).toEqual([]);
  });
  it("leaves an image alone that the saved version has", () => {
    const body = "![](/images/chart.png) ![x](https://example.org/a.png)";
    expect(codes({}, `${body} corrected`, post(body))).toEqual([]);
    expect(codes({ cover: "bed.png" }, "", post("", { cover: "bed.png" }))).toEqual([]);
  });
  it("checks an image that is new, and a description that was taken away", () => {
    const body = "![Chart](/images/chart.png)";
    expect(codes({}, `${body} ![](/images/new.png)`, post(body))).toEqual(["alt_missing"]);
    expect(codes({}, "![](/images/chart.png)", post(body))).toEqual(["alt_missing"]);
  });
  it("checks every image of a post that is not on GitHub yet, and of a site that keeps nothing else", () => {
    const body = "![](/images/chart.png)";
    expect(codes({}, body, post(body, { fileSha: null }))).toEqual(["alt_missing"]);
    expect(codes({}, body, post(body), REGISTRY_SITE)).toEqual(["alt_missing"]);
  });
});

describe("field checks", () => {
  it("passes a complete post", () => {
    expect(checkFields(ok, "Text")).toEqual([]);
  });
  it("blocks an empty title", () => {
    expect(checkFields({ ...ok, title: "  " }, "")[0]).toMatchObject({ code: "title_empty", field: "title" });
  });
  it("blocks a 171 character description with the reason and accepts exactly 160", () => {
    const long = checkFields({ ...ok, description: "x".repeat(171) }, "");
    expect(long).toHaveLength(1);
    expect(long[0]!.message).toBe("The description is 171 characters. The site allows at most 160. Cut 11.");
    expect(checkFields({ ...ok, description: "x".repeat(160) }, "")).toEqual([]);
  });
  it("blocks a bad slug and an unreal date", () => {
    expect(checkFields({ ...ok, slug: "Has Spaces" }, "")[0]!.code).toBe("slug_invalid");
    expect(checkFields({ ...ok, date: "2027-02-30" }, "")[0]!.code).toBe("date_invalid");
  });
  it("names a body image with empty alt text", () => {
    const body = "Intro\n\n![](/blog/gridora/chart-1a2b3c4d.jpg)\n\n![Fine](/blog/gridora/ok-1a2b3c4d.jpg)";
    const problems = checkFields(ok, body);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.message).toContain("chart-1a2b3c4d.jpg");
    expect(problems[0]).toMatchObject({ code: "alt_missing", src: "/blog/gridora/chart-1a2b3c4d.jpg" });
  });
  it("needs alt text for a cover and refuses images linked from elsewhere", () => {
    const p = checkFields(
      { ...ok, cover: "/blog/gridora/c-1a2b3c4d.jpg" },
      "![x](https://example.com/a.png)",
    );
    expect(p.map((x) => x.code).sort()).toEqual(["alt_missing", "image_external"]);
  });
  it("accepts an empty or full canonical address and refuses a partial one", () => {
    expect(checkFields({ ...ok, canonicalUrl: "https://example.com/blog/a" }, "")).toEqual([]);
    expect(checkFields({ ...ok, canonicalUrl: "example.com/a" }, "")[0]!.code).toBe("canonical_invalid");
  });
  it("reads images the way the site does", () => {
    expect(
      extractImages({ cover: "/c.jpg", coverAlt: "c" }, 'a ![b](/x.jpg "t") c').map((i) => i.src),
    ).toEqual(["/c.jpg", "/x.jpg"]);
  });
});

describe("library checks", () => {
  const img = (src: string) => ({ src, alt: "alt", kind: "body" as const });
  it("flags an image that is not uploaded, too large or undescribed", () => {
    const found = new Map([
      ["/blog/a/big-11111111.jpg", { sizeBytes: 2_000_000, description: "d", mimeType: "image/jpeg" }],
      ["/blog/a/bare-22222222.jpg", { sizeBytes: 1000, description: " ", mimeType: "image/jpeg" }],
      ["/blog/a/good-33333333.jpg", { sizeBytes: 1000, description: "d", mimeType: "image/jpeg" }],
    ]);
    const p = checkImagesAgainstLibrary(
      "/blog/a/",
      [
        img("/blog/a/big-11111111.jpg"),
        img("/blog/a/bare-22222222.jpg"),
        img("/blog/a/good-33333333.jpg"),
        img("/blog/a/gone-44444444.jpg"),
      ],
      found,
    );
    expect(p.map((x) => x.code)).toEqual(["image_too_large", "image_no_description", "image_not_in_library"]);
    expect(p[0]!.message).toContain("big-11111111.jpg");
    expect(p[0]!.message).toContain("1 MB or less");
  });
  it("shows a problem once", () => {
    const a = [{ code: "x", field: "body" as const, message: "m" }];
    expect(mergeProblems(a, [...a, { code: "y", field: "slug" as const, message: "n" }])).toHaveLength(2);
  });
});

describe("the other websites of a post", () => {
  const on = { app: "tin-kite", slug: "a-post", category: "", tags: [], date: "2027-01-05" };
  const named = () => "Tin Kite";

  it("asks for an address and a real day on each, and names the website", () => {
    expect(checkSites([on], named)).toEqual([]);
    const [address, day] = checkSites([{ ...on, slug: "", date: "2027-02-30" }], named);
    expect(address).toMatchObject({ code: "slug_empty", field: "slug", app: "tin-kite" });
    expect(address!.message).toContain("on Tin Kite is empty");
    expect(day).toMatchObject({ code: "date_invalid", field: "date", app: "tin-kite" });
    expect(checkSites([{ ...on, slug: "Has Spaces" }], named)[0]!.code).toBe("slug_invalid");
  });
  it("does not say which website it is when the reader may not know it", () => {
    const [problem] = checkSites([{ ...on, slug: "" }], () => null);
    expect(problem!.app).toBe("");
    expect(JSON.stringify(problem)).not.toContain("tin-kite");
  });
});

describe("the schema markup", () => {
  it("has to be JSON-LD before the post can be saved", () => {
    const fields = (schemaMarkup: string) =>
      checkFields({ ...ok, schemaMarkup }, "").map((p) => [p.code, p.field]);
    expect(fields('{"@context":"https://schema.org","@type":"FAQPage"}')).toEqual([]);
    expect(fields('{"@type":')).toEqual([["schema_invalid", "schemaMarkup"]]);
  });
});
