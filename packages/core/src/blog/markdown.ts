import MarkdownIt from "markdown-it";
import { readLinkTag, startsLinkTag } from "./link-options";

/**
 * Raw HTML stays off. The one tag that is read is that of a link with options, and what comes out is the token of a
 * link, never the tag itself: any other attribute, value or address makes it text like all HTML.
 */
const linkTags = (md: InstanceType<typeof MarkdownIt>): void => {
  md.inline.ruler.before("autolink", "link_tag", (state, silent) => {
    if (state.linkLevel > 0) return false;
    const from = state.pos;
    const max = state.posMax;
    const link = readLinkTag(state.src, from);
    const href = link && md.normalizeLink(link.href);
    if (!link || !href || !md.validateLink(href)) return false;
    const start = from + link.length;
    state.pos = start;
    while (
      state.pos < max &&
      !state.src.startsWith("</a>", state.pos) &&
      !startsLinkTag(state.src, state.pos)
    )
      md.inline.skipToken(state);
    const end = state.pos;
    state.pos = from;
    if (end + 4 > max || !state.src.startsWith("</a>", end)) return false;
    if (!silent) {
      const open = state.push("link_open", "a", 1);
      open.attrs = [["href", href]];
      if (link.title) open.attrs.push(["title", link.title]);
      if (link.options.newTab) open.attrs.push(["target", "_blank"]);
      if (link.rel) open.attrs.push(["rel", link.rel]);
      state.pos = start;
      state.posMax = end;
      state.linkLevel++;
      md.inline.tokenize(state);
      state.linkLevel--;
      state.push("link_close", "a", -1);
    }
    state.pos = end + 4;
    state.posMax = max;
    return true;
  });
};

const FOR_SEARCH = ["nofollow", "sponsored", "ugc"];

export type RenderOptions = {
  /** The writer asked for a table of contents. */
  contents?: boolean;
};

/** One heading does not need a list. */
const FEWEST_SECTIONS = 2;
const CONTENTS_TITLE = "Table of contents";

/** Letters and digits of every script, so a heading that is not in Latin letters has an address too. */
const anchorOf = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "") || "section";

/** Gives every H2 an address, and puts a list of links to them before the first one. */
const contentsList = (md: InstanceType<typeof MarkdownIt>): void => {
  md.core.ruler.push("contents", (state) => {
    const used = new Set<string>();
    const sections = state.tokens.flatMap((heading, at) => {
      if (heading.type !== "heading_open" || heading.tag !== "h2" || heading.level > 0) return [];
      const text = (state.tokens[at + 1]?.children ?? [])
        .map((t) => (t.type.endsWith("break") ? " " : t.content))
        .join("")
        .trim();
      if (!text) return [];
      const base = anchorOf(text);
      let anchor = base;
      for (let n = 2; used.has(anchor); n++) anchor = `${base}-${n}`;
      used.add(anchor);
      return [{ heading, at, text, anchor }];
    });
    if (sections.length < FEWEST_SECTIONS) return;
    for (const { heading, anchor } of sections) heading.attrSet("id", anchor);
    const list = new state.Token("html_block", "", 0);
    list.content = [
      `<nav class="post-contents" aria-label="${CONTENTS_TITLE}">`,
      `<p><strong>${CONTENTS_TITLE}</strong></p>`,
      "<ul>",
      ...sections.map((s) => `<li><a href="#${s.anchor}">${md.utils.escapeHtml(s.text)}</a></li>`),
      "</ul>",
      "</nav>",
      "",
    ].join("\n");
    state.tokens.splice(sections[0]!.at, 0, list);
  });
};

const parser = ({ contents = false }: RenderOptions) => {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false }).use(linkTags);
  return contents ? md.use(contentsList) : md;
};

/**
 * Markdown to HTML for the editor preview. Raw HTML in the text is shown as text (never run), links with
 * unsafe schemes are dropped by the parser, and every link opens in a new tab so the editor is not left.
 * `images` maps an address a post uses (/blog/<app>/<file>) to where the Studio can show it.
 */
export function renderMarkdown(
  source: string,
  images: Record<string, string> = {},
  options: RenderOptions = {},
): string {
  const md = parser(options);
  const defaultLink = md.renderer.rules.link_open;
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    const chosen = String(tokens[i]!.attrGet("rel") ?? "")
      .split(" ")
      .filter((w) => FOR_SEARCH.includes(w));
    tokens[i]!.attrSet("target", "_blank");
    tokens[i]!.attrSet("rel", ["noopener", "noreferrer", ...chosen].join(" "));
    return defaultLink ? defaultLink(tokens, i, options, env, self) : self.renderToken(tokens, i, options);
  };
  md.renderer.rules.image = (tokens, i) => {
    const t = tokens[i]!;
    const src = String(t.attrGet("src") ?? "");
    const alt = md.utils.escapeHtml(t.content);
    const shown = images[src];
    if (!shown) {
      return `<span class="preview-missing-image" role="img" aria-label="${alt}">Image not in the library: ${md.utils.escapeHtml(String(src))}</span>`;
    }
    return `<img src="${md.utils.escapeHtml(shown)}" alt="${alt}" loading="lazy" width="1600" height="900">`;
  };
  return md.render(source);
}

export type WebsiteImage = { src: string; width: number | null; height: number | null };

/**
 * Markdown to HTML for a website that reads the post. The same rules against scripts apply. A link has the options its
 * writer chose; without any it opens where the website wants it to. A picture the website cannot get is its description,
 * not a note for the writer.
 */
export function renderForWebsite(
  source: string,
  images: ReadonlyMap<string, WebsiteImage>,
  options: RenderOptions = {},
): string {
  const md = parser(options);
  const text = md.utils.escapeHtml;
  md.renderer.rules.image = (tokens, i) => {
    const t = tokens[i]!;
    const image = images.get(String(t.attrGet("src") ?? ""));
    if (!image) return text(t.content);
    const size = image.width && image.height ? ` width="${image.width}" height="${image.height}"` : "";
    return `<img src="${text(image.src)}" alt="${text(t.content)}" loading="lazy"${size}>`;
  };
  return md.render(source);
}

/** Headings of level 2, for the "In this article" list the site adds from three of them. */
export function sectionHeadings(source: string): string[] {
  return [...source.matchAll(/^## +(.+?) *#*$/gm)].map((m) => m[1]!);
}
