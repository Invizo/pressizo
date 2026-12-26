import MarkdownIt from "markdown-it";
import type { Token } from "markdown-it";

/**
 * Ideas are saved as Markdown with bold, italic, links, lists and quotes. Headings, tables, images and code are
 * off, so text that only looks like them ("## launch") stays exactly what was typed. Raw HTML is never run.
 */
const parser = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false }).disable([
  "heading",
  "lheading",
  "table",
  "hr",
  "code",
  "fence",
  "backticks",
  "image",
  "reference",
]);
parser.renderer.rules.link_open = (tokens, i, options, _env, self) => {
  tokens[i]!.attrSet("target", "_blank");
  tokens[i]!.attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, i, options);
};

/** An idea as HTML for the content plan. */
export const renderIdea = (markdown: string): string => parser.render(markdown);

function inlineText(tokens: readonly Token[]): string {
  let out = "";
  let link: { href: string; from: number } | null = null;
  for (const t of tokens) {
    if (t.type === "softbreak" || t.type === "hardbreak") out += "\n";
    else if (t.type === "link_open")
      link = t.markup === "linkify" ? null : { href: String(t.attrGet("href") ?? ""), from: out.length };
    else if (t.type === "link_close") {
      if (link && out.slice(link.from) !== link.href) out += ` (${link.href})`;
      link = null;
    } else out += t.content;
  }
  return out;
}

/**
 * An idea as plain text, for a social post, a title or a log line. Networks show no bold or italic, so only the
 * words stay; list items keep a bullet or their number, and a link keeps its address in brackets.
 */
export function ideaPlainText(markdown: string): string {
  const blocks: string[] = [];
  /** The lists around the current text, outermost first. `next` is null for a bulleted one. */
  const lists: { next: number | null; mark: string }[] = [];
  let atItemStart = false;
  let listHasText = false;
  for (const t of parser.parse(markdown, {})) {
    if (t.type === "bullet_list_open") lists.push({ next: null, mark: "" });
    else if (t.type === "ordered_list_open")
      lists.push({ next: Number(t.attrGet("start") ?? 1), mark: t.markup });
    else if (t.type === "bullet_list_close" || t.type === "ordered_list_close") {
      lists.pop();
      if (lists.length === 0) listHasText = false;
    } else if (t.type === "list_item_open") atItemStart = true;
    else if (t.type === "inline") {
      const text = inlineText(t.children ?? []);
      const list = lists.at(-1);
      if (!list) {
        blocks.push(text);
        continue;
      }
      const lead = !atItemStart ? "" : list.next === null ? "• " : `${list.next++}${list.mark} `;
      const line = "  ".repeat(lists.length - 1) + lead + text;
      // Items of one list sit on lines of their own, without an empty line between them.
      if (listHasText) blocks[blocks.length - 1] += `\n${line}`;
      else blocks.push(line);
      listHasText = true;
      atItemStart = false;
    }
  }
  return blocks.join("\n\n");
}

/** The first line of an idea, as the title of its card. */
export const ideaTitle = (markdown: string): string =>
  (
    ideaPlainText(markdown)
      .split("\n")
      .find((line) => line.trim()) ?? ""
  )
    .replace(/^\s*•\s+/, "")
    .trim();
