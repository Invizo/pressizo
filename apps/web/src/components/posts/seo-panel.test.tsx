// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { PostFields } from "@studio/core/blog/draft";
import { viewOf } from "@studio/core/site/profile";
import { SINGLE_SITE } from "@studio/core/testing/site";
import { afterEach, expect, it } from "vitest";
import { SeoPanel } from "./seo-panel";

afterEach(cleanup);

const fields: PostFields = {
  title: "Hello",
  slug: "hello",
  description: "",
  date: "2026-12-01",
  cover: "",
  coverAlt: "",
  seoTitle: "",
  canonicalUrl: "",
  tags: [],
  category: "",
  sites: [],
};
const note = (sent: { tags: string | null; seoTitle: string | null; canonicalUrl: string | null }) => {
  const site = viewOf({ ...SINGLE_SITE, fields: { ...SINGLE_SITE.fields, ...sent } });
  render(<SeoPanel site={site} app="blog" fields={fields} canWrite onChange={() => {}} />);
  return screen.queryByTestId("not-on-site")?.textContent ?? null;
};

it("says which search fields stay in the Studio, and nothing when the site has them all", () => {
  expect(note({ tags: null, seoTitle: null, canonicalUrl: null })).toContain("These three fields");
  cleanup();
  const one = note({ tags: "tags", seoTitle: "seo.title", canonicalUrl: null });
  expect(one).toMatch(/^Canonical .* is not sent to the site yet\.$/);
  cleanup();
  const two = note({ tags: null, seoTitle: null, canonicalUrl: "canonical" });
  expect(two).toMatch(/ and tags are not sent to the site yet\.$/);
  cleanup();
  expect(note({ tags: "tags", seoTitle: "seo.title", canonicalUrl: "canonical" })).toBeNull();
});
