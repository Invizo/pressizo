/** Bodies the visual editor must keep byte for byte. Each is already in the form the editor writes. */
export const SUPPORTED_BODIES: Record<string, string> = {
  paragraphs: "First paragraph.\n\nSecond paragraph with a second line break  \nkept inside.",
  headings: "## Section\n\nText.\n\n### Subsection\n\nMore text.",
  emphasis: "Some **bold** and _italic_ and **_both_** words, plus `inline code`.",
  link: "Read [the guide](https://example.com/guide) before you start.",
  linkTitle: '[a link](https://example.com "with a title")',
  linkOption: 'Buy <a href="https://example.com" rel="sponsored">this one</a> today.',
  linkOptions:
    '<a href="https://example.com/?a=1&amp;b=2" title="A &quot;title&quot;" target="_blank" rel="noopener nofollow sponsored ugc">First words</a> of a line.',
  linkOptionsAlone: '<a href="https://example.com" target="_blank" rel="noopener">https://example.com</a>',
  linkOptionsMarked:
    '**Bold with <a href="https://example.com" rel="ugc">a link</a> in it** and <a href="https://example.com" rel="ugc">**bold** and _italic_ inside</a>',
  linkOptionsBeside:
    '<a href="https://example.com" rel="nofollow">one</a><a href="https://example.com" rel="sponsored">two</a>[three](https://example.com)',
  linkOptionsInList:
    '- <a href="mailto:you@example.com" rel="nofollow">write</a>\n- two\n\n> <a href="/shop" rel="ugc">quoted</a>',
  linkOptionsInTable:
    '| a | b |\n| --- | --- |\n| <a href="https://example.com/a\\|b" target="_blank" rel="noopener">x</a> | 2 |',
  linkOptionsInCode: '`<a href="https://example.com" rel="ugc">x</a>`',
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
  tableCompact: "| a | b |\n|---|---|\n| 1 | 2 |",
  tablePadded:
    "Before.\n\n| Plan  | Price |\n| :---- | ----: |\n| Basic |     9 |\n| Pro   |    29 |\n\nAfter.",
  tableSpaced: "| Feature | Yes |\n| --- | :-: |\n| **Bold** and _soft_ | [link](https://example.com) |",
  tableNoOuterPipes: "a | b\n--- | ---\n1 | 2",
  tableEmptyCells: "| a |  |\n| --- | --- |\n|  | 2 |",
  tableOneColumn: "| a |\n|---|\n| 1 |",
  tableHeaderOnly: "| a | b |\n| --- | --- |",
  tableShortRow: "| a | b |\n| --- | --- |\n| 1 |",
  tableEscapedPipe: "| a | b |\n| --- | --- |\n| x \\| y | `p \\| q` |",
  tableInQuote: "> | a | b |\n> | --- | --- |\n> | 1 | 2 |",
  empty: "",
};

/** Bodies the visual editor cannot reproduce exactly. They must open in Markdown mode. */
export const UNSUPPORTED_BODIES: Record<string, string> = {
  tableLineBreak: "| a | b |\n| --- | --- |\n| one<br>two | 2 |",
  tableTooManyCells: "| a | b |\n| --- | --- |\n| 1 | 2 | 3 |",
  tableStruckText: "| a | b |\n| --- | --- |\n| ~~1~~ | 2 |",
  tableImage: "| a | b |\n| --- | --- |\n| ![x](/blog/example-app/a.png) | 2 |",
  tableCodePipe: "| a | b |\n| --- | --- |\n| `p | q` | 2 |",
  tableTouchingText: "Text right above\n| a | b |\n| --- | --- |\n| 1 | 2 |",
  rawHtml: '<div class="note">Raw HTML block</div>',
  inlineHtml: "A paragraph with <kbd>Ctrl</kbd> inside.",
  linkClass: '<a href="https://example.com" class="button">A link</a>',
  linkOtherOrder: '<a rel="nofollow" href="https://example.com">A link</a>',
  linkNoreferrer: '<a href="https://example.com" target="_blank" rel="noopener noreferrer">A link</a>',
  linkTagNoOption: '<a href="https://example.com">A link</a>',
  linkOptionsNoEnd: '<a href="https://example.com" rel="ugc">A link',
  linkInLink: '<a href="https://example.com" rel="ugc">a [b](https://example.org) c</a>',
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
