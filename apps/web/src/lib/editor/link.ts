import type { JSONContent, MarkdownToken } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import {
  LINK_OPTIONS,
  linkTag,
  readLinkTag,
  type LinkOption,
  type LinkOptions,
} from "@studio/core/blog/link-options";

const marker = (option: LinkOption) => `data-link-${option.toLowerCase()}`;

/** A link holds no link: an address among its words is text. */
const withoutLinks = (tokens: MarkdownToken[]): MarkdownToken[] =>
  tokens.map((token) =>
    token.type === "link"
      ? { type: "text", raw: token.raw, text: token.raw }
      : token.tokens
        ? { ...token, tokens: withoutLinks(token.tokens) }
        : token,
  );

/**
 * A link of a blog post, with its options. They have attributes of their own in the editor, so `target` and `rel` of
 * a link pasted from another page do not count as chosen by the writer.
 */
export const BlogLink = Link.extend({
  addAttributes() {
    const { href, title } = this.parent?.() as Record<string, object>;
    const options = LINK_OPTIONS.map((option) => [
      option,
      {
        default: false,
        parseHTML: (element: HTMLElement) => element.hasAttribute(marker(option)),
        renderHTML: (attributes: Partial<LinkOptions>) =>
          attributes[option] ? { [marker(option)]: "" } : {},
      },
    ]);
    return { href, title, ...Object.fromEntries(options) };
  },
  markdownTokenizer: {
    name: "linkTag",
    level: "inline",
    start: (text) => text.search(/<a\s/i),
    tokenize: (text, _tokens, lexer) => {
      const link = readLinkTag(text);
      const rest = link && /^((?:(?!<a\s)[\s\S])*?)<\/a>/i.exec(text.slice(link.length));
      if (!link || !rest) return undefined;
      return {
        type: "link",
        raw: text.slice(0, link.length + rest[0].length),
        href: link.href,
        title: link.title,
        options: link.options,
        tokens: withoutLinks(lexer.inlineTokens(rest[1]!)),
      };
    },
  },
  parseMarkdown: (token, h) =>
    h.applyMark("link", h.parseInline(token.tokens ?? []), {
      href: token.href,
      title: token.title || null,
      ...(token.options as LinkOptions | undefined),
    }),
  renderMarkdown(node: JSONContent, h, context) {
    const {
      href = "",
      title = null,
      ...options
    } = (node.attrs ?? {}) as LinkOptions & {
      href?: string;
      title?: string | null;
    };
    const tag = linkTag({ href, title }, options);
    return tag ? `${tag}${h.renderChildren(node)}</a>` : (this.parent?.(node, h, context) ?? "");
  },
});
