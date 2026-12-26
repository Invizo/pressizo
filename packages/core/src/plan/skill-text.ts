import MarkdownIt from "markdown-it";

/**
 * Writing skills are Markdown. Raw HTML is shown as text and never run, because skills often hold tags such as
 * <example> that the AI reads. A single line break stays a line break. A picture becomes a link to it: the AI gets
 * only the text, and opening the preview must not load anything from another website.
 */
const parser = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
parser.renderer.rules.link_open = (tokens, i, options, _env, self) => {
  tokens[i]!.attrSet("target", "_blank");
  tokens[i]!.attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, i, options);
};
parser.renderer.rules.image = (tokens, i) => {
  const t = tokens[i]!;
  const src = parser.utils.escapeHtml(String(t.attrGet("src") ?? ""));
  return `<a href="${src}" target="_blank" rel="noopener noreferrer">${parser.utils.escapeHtml(t.content) || src}</a>`;
};
parser.core.ruler.push("skill", (state) => {
  state.tokens.forEach((t, i) => {
    // The page has its own headings above, so "# Title" is a level 3 that looks like a level 1.
    const level = /^heading_/.test(t.type) && Number(t.tag.slice(1));
    if (level) {
      if (t.nesting === 1) t.attrSet("class", `h${level}`);
      t.tag = `h${Math.min(6, level + 2)}`;
    }
    const item = state.tokens[i - 2];
    const first = t.children?.[0];
    if (t.type !== "inline" || item?.type !== "list_item_open" || first?.type !== "text") return;
    const box = /^\[([ xX])\](?= )/.exec(first.content);
    if (!box) return;
    first.content = first.content.slice(box[0].length);
    const done = box[1] !== " ";
    const input = new state.Token("html_inline", "", 0);
    input.content = `<input type="checkbox" disabled${done ? " checked" : ""} aria-label="${done ? "Done" : "Not done"}">`;
    t.children!.unshift(input);
    item.attrSet("class", "task");
  });
});

/** A skill as HTML, for its preview. */
export const renderSkill = (markdown: string): string => parser.render(markdown);

/** The words of a skill without the Markdown marks, for the list of saved skills. */
export function skillExcerpt(markdown: string): string {
  return parser
    .parse(markdown, {})
    .flatMap((t) => {
      if (t.type === "fence" || t.type === "code_block") return [t.content.trimEnd()];
      if (t.type !== "inline") return [];
      const words = (t.children ?? []).map((c) =>
        c.type === "softbreak" || c.type === "hardbreak" ? "\n" : c.type === "html_inline" ? "" : c.content,
      );
      return [words.join("").trim()];
    })
    .join("\n");
}
