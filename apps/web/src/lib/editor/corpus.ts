/** Bodies the visual editor must keep byte for byte. Each is already in the form the editor writes. */
export const SUPPORTED_BODIES: Record<string, string> = {
  paragraphs: "First paragraph.\n\nSecond paragraph with a second line break  \nkept inside.",
  headings: "## Section\n\nText.\n\n### Subsection\n\nMore text.",
  emphasis: "Some **bold** and _italic_ and **_both_** words, plus `inline code`.",
  link: "Read [the guide](https://example.com/guide) before you start.",
  linkTitle: '[a link](https://example.com "with a title")',
  softBreak: "Line one\nline two",
  mailto: "Write to [the team](mailto:you@example.com).",
  bulletList: "- one\n- two\n- three",
  orderedList: "1. first\n2. second\n3. third",
  nestedList: "- one\n  - inner\n- two",
  quote: "> A quoted line.",
  codeBlock: "```\nconst a = 1;\n```",
  codeBlockLanguage: "```ts\nconst a: number = 1;\n```",
  image: "![A grey square](/blog/example-app/square.png)",
  mixed:
    "## Title of a section\n\nIntro with **bold** text.\n\n- item with [a link](https://example.com)\n- item two\n\n> Quote\n\n![Alt text](/blog/example-app/pic.webp)\n\nClosing line.",
  empty: "",
};

/** Bodies the visual editor cannot reproduce exactly. They must open in Markdown mode. */
export const UNSUPPORTED_BODIES: Record<string, string> = {
  table: "| a | b |\n|---|---|\n| 1 | 2 |",
  rawHtml: '<div class="note">Raw HTML block</div>',
  inlineHtml: "A paragraph with <kbd>Ctrl</kbd> inside.",
  strikethrough: "Some ~~removed~~ text.",
  horizontalRule: "Before\n\n---\n\nAfter",
  headingFour: "#### Too deep",
  headingOne: "# Top level",
  externalImage: "![Remote](https://example.org/a.png)",
  asteriskItalic: "Some *italic* text.",
  footnote: "Text with a note[^1].\n\n[^1]: The note.",
  taskList: "- [ ] open\n- [x] done",
  referenceLink: "A [reference][r] link.\n\n[r]: https://example.com",
};
