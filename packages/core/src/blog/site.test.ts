import { describe, expect, it } from "vitest";
import { SINGLE_SITE } from "../testing/site";
import { goesLive, leavesSite, visibilityLine } from "./site";

describe("what a commit means for the site", () => {
  it("on the site's branch, or before a repository is connected: the next deploy decides", () => {
    for (const branch of ["main", null]) {
      expect(goesLive(SINGLE_SITE, branch)).toBe(
        "It goes live on blog.example.com after the next site deploy.",
      );
      expect(leavesSite(SINGLE_SITE, branch)).toBe("It leaves blog.example.com after the next site deploy.");
    }
  });

  it("on another branch: names it and says the site does not change", () => {
    const site = { ...SINGLE_SITE, siteBranch: "live" };
    for (const text of [goesLive(site, "main"), leavesSite(site, "main")]) {
      expect(text).toContain('"main", not to "live"');
      expect(text).toContain("blog.example.com");
      expect(text).not.toContain("after the next site deploy");
    }
  });

  it("names no address before the site is set up", () => {
    expect(goesLive(null, "main")).toBe("It goes live on your site after the next site deploy.");
  });

  it("says what the file says, whichever way round the site has it", () => {
    expect(visibilityLine(SINGLE_SITE, true)).toBe("draft: false");
    const fields = { ...SINGLE_SITE.fields, visibility: { field: "published", visibleWhen: true } };
    expect(visibilityLine({ fields }, true)).toBe("published: true");
    expect(visibilityLine({ fields }, false)).toBe("published: false");
  });
});
