import MarkdownIt from "markdown-it";

/**
 * Markdown to HTML for the editor preview. Raw HTML in the text is shown as text (never run), links with
 * unsafe schemes are dropped by the parser, and every link opens in a new tab so the editor is not left.
 * `images` maps an address a post uses (/blog/<app>/<file>) to where the Studio can show it.
 */
export function renderMarkdown(source: string, images: Record<string, string> = {}): string {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false });
  const defaultLink = md.renderer.rules.link_open;
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    tokens[i]!.attrSet("target", "_blank");
    tokens[i]!.attrSet("rel", "noopener noreferrer");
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
 * Markdown to HTML for a website that reads the post. The same rules against scripts apply. Links open where the website
 * wants them to, and a picture the website cannot get is its description, not a note for the writer.
 */
export function renderForWebsite(source: string, images: ReadonlyMap<string, WebsiteImage>): string {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false });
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
