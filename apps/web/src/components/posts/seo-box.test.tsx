// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PostFields } from "@studio/core/blog/draft";
import { viewOf } from "@studio/core/site/profile";
import { SINGLE_SITE } from "@studio/core/testing/site";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { editorText as t } from "../../lib/editor-text";
import { SeoBox, type SeoTab } from "./seo-box";

afterEach(cleanup);

const empty: PostFields = {
  title: "How to fold a paper boat",
  slug: "paper-boat",
  description: "",
  date: "2026-12-01",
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

function Box({ start, sent = true }: { start: Partial<PostFields>; sent?: boolean }) {
  const [fields, setFields] = useState({ ...empty, ...start });
  const [tab, setTab] = useState<SeoTab>("general");
  const names = sent
    ? { seoTitle: "seo.title", canonicalUrl: "canonical" }
    : { seoTitle: null, canonicalUrl: null };
  return (
    <SeoBox
      site={viewOf({ ...SINGLE_SITE, fields: { ...SINGLE_SITE.fields, ...names } })}
      app="blog"
      fields={fields}
      body="A paper boat floats."
      coverSrc={null}
      canWrite
      canChangeLink
      descriptionMax={null}
      descriptionHelp={null}
      tab={tab}
      onTab={setTab}
      errorFor={() => undefined}
      onChange={(key, value) => setFields((f) => ({ ...f, [key]: value }))}
    />
  );
}
const score = () => screen.getByTestId("seo-score").textContent;

describe("the SEO box below the text", () => {
  it("gives a score once there is a focus keyword, and lists what is done and what is not", async () => {
    render(<Box start={{ description: "Fold one." }} />);
    expect(score()).toBe(t.seoNoScore);
    await userEvent.type(screen.getByLabelText(t.keywordLabel), "paper boat");
    expect(score()).toMatch(/^SEO score \d+ of 100/);
    const basic = screen.getByTestId("seo-basic").textContent;
    expect(basic).toContain(`${t.seoDone} The focus keyword is in the SEO title.`);
    expect(basic).toContain(`${t.seoOpen} Use the focus keyword in the description.`);
  });

  it("shows the SEO title in the preview, and says when the site does not get it", async () => {
    render(<Box start={{}} sent={false} />);
    expect(screen.queryByTestId("not-on-site")).toBeNull();
    await userEvent.type(screen.getByLabelText(t.seoTitleLabel), "Paper boats");
    expect(screen.getByTestId("seo-preview-title").textContent).toBe("Paper boats");
    expect(screen.getByTestId("not-on-site").textContent).toBe(t.seoTitleNotSent);
    cleanup();
    render(<Box start={{ seoTitle: "Paper boats" }} />);
    expect(screen.queryByTestId("not-on-site")).toBeNull();
  });

  it("opens the snippet by itself only while there is no description", () => {
    const open = () => screen.getByLabelText(t.descriptionLabel).closest("details")!.open;
    render(<Box start={{}} />);
    expect(open()).toBe(true);
    cleanup();
    render(<Box start={{ description: "Fold one." }} />);
    expect(open()).toBe(false);
  });

  it("has the canonical address under Advanced and a shared link under Social", async () => {
    render(<Box start={{}} />);
    await userEvent.click(screen.getByRole("tab", { name: t.seoTabs.advanced }));
    expect(
      screen
        .getByRole("tabpanel", { name: t.seoTabs.advanced })
        .contains(screen.getByLabelText(t.canonicalLabel)),
    ).toBe(true);
    expect(
      screen
        .getByRole("tabpanel", { name: t.seoTabs.advanced })
        .contains(screen.getByLabelText(t.schemaLabel)),
    ).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: t.seoTabs.social }));
    expect(screen.getByTestId("social-preview").textContent).toContain(empty.title);
  });
});
