import { mergeAttributes } from "@tiptap/core";
import Italic from "@tiptap/extension-italic";
import Image, { type ImageOptions } from "@tiptap/extension-image";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { BlogLink } from "./link";
import { tableExtensions } from "./table";

/**
 * Italic is written with underscores, like the toolbar of the Markdown mode does (`applyFormat`), so a post
 * made in either mode produces the same text. The default serializer uses asterisks.
 */
const UnderscoreItalic = Italic.extend({
  renderMarkdown: (node, h) => `_${h.renderChildren(node)}_`,
});

/**
 * Image node limited to site-relative addresses: anything else is refused when it comes in. The address
 * stored in the post never changes; `resolve` only decides what the browser loads to show it.
 */
const SiteImage = Image.extend<ImageOptions & { resolve: (src: string) => string }>({
  addOptions() {
    return {
      inline: false,
      allowBase64: false,
      HTMLAttributes: {},
      resize: false as const,
      ...this.parent?.(),
      resolve: (src: string) => src,
    };
  },
  parseHTML() {
    return [{ tag: 'img[src^="/"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    const src = typeof HTMLAttributes.src === "string" ? this.options.resolve(HTMLAttributes.src) : "";
    return ["img", mergeAttributes(HTMLAttributes, { src })];
  },
});

const link = {
  openOnClick: false,
  autolink: false,
  linkOnPaste: true,
  protocols: ["http", "https", "mailto"],
  HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
};
const markdown = Markdown.configure({ indentation: { style: "space", size: 2 } });

/**
 * What an idea in the content plan can hold: bold, italic, link, lists and quote. The plan shows ideas with the
 * same set (`renderIdea`), so nothing can be written here that the list would not show.
 */
export function ideaExtensions() {
  return [
    StarterKit.configure({
      heading: false,
      code: false,
      codeBlock: false,
      strike: false,
      underline: false,
      trailingNode: false,
      horizontalRule: false,
      link,
      italic: false,
    }),
    UnderscoreItalic,
    markdown,
  ];
}

/**
 * Everything the visual editor can hold. Only what the toolbar offers: headings 2 and 3, bold, italic, link,
 * lists, quote, code, images and tables. Anything else in a post makes it open in Markdown mode instead.
 */
export function blogExtensions(options: { resolveImage?: (src: string) => string } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      strike: false,
      underline: false,
      trailingNode: false,
      horizontalRule: false,
      link: false,
      italic: false,
    }),
    BlogLink.configure(link),
    UnderscoreItalic,
    SiteImage.configure({ inline: false, allowBase64: false, resolve: options.resolveImage ?? ((s) => s) }),
    ...tableExtensions,
    markdown,
  ];
}
