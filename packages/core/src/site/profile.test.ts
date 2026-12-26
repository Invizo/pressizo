import { describe, expect, it } from "vitest";
import { REGISTRY_SITE, SINGLE_SITE } from "../testing/site";
import {
  imagePath,
  imageUrl,
  isSiteFile,
  matchImageUrl,
  matchPostUrl,
  postFolder,
  postPath,
  postUrl,
  sectionsFolder,
  SINGLE_APP,
  type SiteProfile,
} from "./profile";
import { readProfile } from "./validate";

const site = (change: Partial<SiteProfile>): SiteProfile => ({ ...SINGLE_SITE, ...change });
const FOLDERS = site({
  sections: "folders",
  singleName: null,
  postPath: "content/{app}/posts/{slug}.md",
  imagePath: "static/{app}",
  imageUrl: "/{app}",
  postUrl: "/{app}/{slug}/",
});

describe("where things are", () => {
  it("keeps the paths and addresses an installation in use has", () => {
    expect(postPath(REGISTRY_SITE, "gridora", "sync-stock")).toBe("src/content/blog/gridora/sync-stock.md");
    expect(postFolder(REGISTRY_SITE, "gridora")).toBe("src/content/blog/gridora");
    expect(sectionsFolder(REGISTRY_SITE)).toBe("src/content/blog");
    expect(imagePath(REGISTRY_SITE, "gridora", "a-1.png")).toBe("public/blog/gridora/a-1.png");
    expect(imageUrl(REGISTRY_SITE, "gridora", "a-1.png")).toBe("/blog/gridora/a-1.png");
    expect(postUrl(REGISTRY_SITE, "gridora", "sync")).toBe(`${REGISTRY_SITE.siteUrl}/gridora/blog/sync/`);
  });

  it("one blog without sections", () => {
    expect(postPath(SINGLE_SITE, SINGLE_APP, "hello")).toBe("content/posts/hello.md");
    expect(postFolder(SINGLE_SITE, SINGLE_APP)).toBe("content/posts");
    expect(sectionsFolder(SINGLE_SITE)).toBeNull();
    expect(imageUrl(SINGLE_SITE, SINGLE_APP, "a.png")).toBe("/images/a.png");
    expect(postUrl(SINGLE_SITE, SINGLE_APP, "hello")).toBe("https://blog.example.com/posts/hello/");
  });

  it("a section in the middle of the path", () => {
    expect(postPath(FOLDERS, "guides", "hello")).toBe("content/guides/posts/hello.md");
    expect(postFolder(FOLDERS, "guides")).toBe("content/guides/posts");
    expect(sectionsFolder(FOLDERS)).toBe("content");
  });

  it("refuses names that would leave the folder", () => {
    for (const bad of ["../x", "a/b", "", "Upper", ".x"]) {
      expect(() => postPath(REGISTRY_SITE, "gridora", bad)).toThrow();
      expect(() => postPath(REGISTRY_SITE, bad, "x")).toThrow();
    }
    for (const bad of ["../x.png", "a/b.png", "", "a..b.png"])
      expect(() => imagePath(REGISTRY_SITE, "gridora", bad)).toThrow();
  });

  it("finds the file an image address means, for the right section only", () => {
    expect(matchImageUrl(REGISTRY_SITE, "gridora", "/blog/gridora/a-1.png")).toBe("a-1.png");
    expect(matchImageUrl(REGISTRY_SITE, "gridora", "/blog/odoosync/a-1.png")).toBeNull();
    expect(matchImageUrl(REGISTRY_SITE, "gridora", "/blog/gridora/deep/a.png")).toBeNull();
    expect(matchImageUrl(SINGLE_SITE, SINGLE_APP, "/images/a.png")).toBe("a.png");
    expect(matchImageUrl(SINGLE_SITE, SINGLE_APP, "https://example.com/images/a.png")).toBeNull();
  });
});

describe("which post a page of the site is", () => {
  it("knows posts and the list of posts", () => {
    expect(matchPostUrl(REGISTRY_SITE, "/gridora/blog/sync/")).toEqual({ app: "gridora", slug: "sync" });
    expect(matchPostUrl(REGISTRY_SITE, "/gridora/blog/sync")).toEqual({ app: "gridora", slug: "sync" });
    expect(matchPostUrl(REGISTRY_SITE, "/gridora/blog/")).toEqual({ app: "gridora", slug: null });
    expect(matchPostUrl(REGISTRY_SITE, "/gridora/")).toBeNull();
    expect(matchPostUrl(SINGLE_SITE, "/posts/hello/")).toEqual({ app: SINGLE_APP, slug: "hello" });
    expect(matchPostUrl(SINGLE_SITE, "/posts/")).toEqual({ app: SINGLE_APP, slug: null });
    expect(matchPostUrl(SINGLE_SITE, "/pricing/")).toBeNull();
  });

  it("does not take the home page for the list of posts when posts are at the root", () => {
    expect(matchPostUrl(site({ postUrl: "/{slug}/" }), "/")).toBeNull();
    expect(matchPostUrl(site({ postUrl: "/{slug}/" }), "/hello/")).toEqual({
      app: SINGLE_APP,
      slug: "hello",
    });
  });

  it("counts the folder a site is served from", () => {
    const pages = site({ siteUrl: "https://example.github.io/notes" });
    expect(postUrl(pages, SINGLE_APP, "hello")).toBe("https://example.github.io/notes/posts/hello/");
    expect(matchPostUrl(pages, "/notes/posts/hello/")).toEqual({ app: SINGLE_APP, slug: "hello" });
    expect(matchPostUrl(pages, "/posts/hello/")).toBeNull();
  });
});

describe("a setup that cannot work is refused", () => {
  const problemOf = (input: unknown): string[] => {
    const read = readProfile(input);
    return read.ok ? [] : read.problems.map((p) => p.field);
  };

  it("takes the profiles of real sites", () => {
    for (const good of [REGISTRY_SITE, SINGLE_SITE, FOLDERS])
      expect(readProfile(structuredClone(good))).toEqual({ ok: true, profile: good });
  });

  it("tidies what a person types", () => {
    const read = readProfile({
      ...SINGLE_SITE,
      siteUrl: " https://blog.example.com/ ",
      imagePath: "static/images/",
      imageUrl: "/images/",
      siteBranch: " main ",
    });
    expect(read).toEqual({ ok: true, profile: SINGLE_SITE });
  });

  it.each([
    ["outside the repository", { postPath: "../secrets/{slug}.md" }, "postPath"],
    ["from the root of the disk", { postPath: "/etc/{slug}.md" }, "postPath"],
    ["the folder of Git", { postPath: ".git/{slug}.md" }, "postPath"],
    ["workflows, which would run code", { postPath: ".github/workflows/{slug}.md" }, "postPath"],
    ["no slug", { postPath: "content/posts/post.md" }, "postPath"],
    ["the slug is a folder", { postPath: "content/{slug}/index.md" }, "postPath"],
    ["another kind of file", { postPath: "content/{slug}.mdx" }, "postPath"],
    ["a section in a single blog", { postPath: "content/{app}/{slug}.md" }, "postPath"],
    ["an unknown placeholder", { postPath: "content/{year}/{slug}.md" }, "postPath"],
    ["images outside", { imagePath: "public/../../x" }, "imagePath"],
    ["images in the folder of Git", { imagePath: ".git/hooks" }, "imagePath"],
    ["image address without a slash", { imageUrl: "images" }, "imageUrl"],
    ["image address on another site", { imageUrl: "//cdn.example.com" }, "imageUrl"],
    ["post address without the slug", { postUrl: "/posts/" }, "postUrl"],
    ["not a web address", { siteUrl: "blog.example.com" }, "siteUrl"],
    ["another kind of address", { siteUrl: "javascript:alert(1)" }, "siteUrl"],
    ["an address with a password", { siteUrl: "https://a:b@example.com" }, "siteUrl"],
    ["no branch", { siteBranch: "" }, "siteBranch"],
    ["no name for the blog", { singleName: " " }, "singleName"],
    ["an unknown kind of sections", { sections: "many" }, "sections"],
  ])("%s", (_name, change, field) => {
    expect(problemOf({ ...SINGLE_SITE, ...change })).toEqual([field]);
  });

  it("sections need {app} in the post path and the post address, and say so", () => {
    const read = readProfile({ ...FOLDERS, postPath: "content/{slug}.md", postUrl: "/{slug}/" });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems.map((p) => p.field)).toEqual(["postPath", "postUrl"]);
    expect(read.problems[0]!.message).toContain("{app}");
  });

  it("the image folder and the image address name the section together", () => {
    expect(problemOf({ ...FOLDERS, imageUrl: "/images" })).toEqual(["imageUrl"]);
  });

  it("two fields cannot have one name, and a field cannot be a group as well", () => {
    const fields = SINGLE_SITE.fields;
    expect(problemOf({ ...SINGLE_SITE, fields: { ...fields, tags: "title" } })).toEqual(["fields.tags"]);
    expect(problemOf({ ...SINGLE_SITE, fields: { ...fields, tags: "cover" } })).toEqual(["fields.tags"]);
    expect(problemOf({ ...SINGLE_SITE, fields: { ...fields, title: "a: b" } })).toEqual(["fields.title"]);
    expect(problemOf({ ...SINGLE_SITE, fields: { ...fields, title: "__proto__" } })).toEqual([
      "fields.title",
    ]);
    expect(problemOf({ ...SINGLE_SITE, fields: { ...fields, title: "" } })).toEqual(["fields.title"]);
  });

  it("a needed description needs a field, and its limit is a real number", () => {
    const fields = { ...SINGLE_SITE.fields, description: null };
    expect(problemOf({ ...SINGLE_SITE, fields, description: { required: true, max: null } })).toEqual([
      "fields.description",
    ]);
    for (const max of [0, 1001, 1.5, "160"])
      expect(problemOf({ ...SINGLE_SITE, description: { required: false, max } })).toEqual([
        "description.max",
      ]);
  });

  it("anything that is not a setup", () => {
    for (const input of [null, "x", [], {}]) expect(readProfile(input).ok).toBe(false);
  });
});

describe("paths the Studio may write", () => {
  it.each([
    ["src/content/blog/gridora/post.md", true],
    ["public/blog/gridora/cover.jpg", true],
    ["src/apps/registry.ts", false],
    ["src/content/blog/gridora/../../../x.md", false],
    ["src/content/blog/gridora/sub/post.md", false],
    ["public/blog/Gridora/cover.jpg", false],
    [".github/workflows/deploy.yml", false],
    ["/src/content/blog/gridora/post.md", false],
  ])("%s -> %s", (path, allowed) => {
    expect(isSiteFile(REGISTRY_SITE, path)).toBe(allowed);
  });

  it.each([
    ["content/posts/hello.md", true],
    ["static/images/a-1.png", true],
    ["content/posts/sub/hello.md", false],
    ["content/posts/Hello.md", false],
    ["content/posts/hello.mdx", false],
    ["content/postsXhello.md", false],
    ["static/images/.htaccess", false],
    ["static/images/sub/a.png", false],
    ["static/images", false],
    ["hugo.toml", false],
  ])("on a single blog: %s -> %s", (path, allowed) => {
    expect(isSiteFile(SINGLE_SITE, path)).toBe(allowed);
  });
});
