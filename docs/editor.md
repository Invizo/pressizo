# The post editors

## Blog posts: how the page is arranged

The title and the text come first. The settings of the post (save button, date, description, web address, cover image, search fields, history, delete) are a column on the right from 48rem of content width, and follow below the text on narrower screens, in the same order.

- "Write" and "Preview" switch the text column at every width. The text area stays on the page, hidden, while the preview shows, so nothing typed is lost by switching.
- Nothing says what is missing until the member presses a button that saves to GitHub: "Save to GitHub", "Send for review", "Make visible" or "Schedule". The character count of the description always shows.
- That press shows every error at its field, the list "Fix before saving to GitHub" and how many things are missing, moves focus to the first field with a problem and sends nothing. The messages then follow the text until a save works. The server checks the same rules again.
- When posts are kept in the Studio, the card "Websites" lists the websites the member may write for, the main one first. A ticked one shows its own category, tags, web address and date. The text is shared.
- The SEO title, tags and canonical address are not sent to the site yet. One note above the three fields says so.

## Blog posts: visual editor and Markdown mode

The post body opens in a visual editor (Tiptap, pinned at 3.35.3) when the stored Markdown can be shown without changing it. The editor offers what the toolbar offers: headings 2 and 3, bold, italic, link, bulleted and numbered lists, quote, code and images from the file library. It reads and writes Markdown only. The title, description, date, cover, slug and the Studio-only fields are separate form fields and are never part of the body, so the file saved to GitHub keeps the six site fields (`packages/github/src/frontmatter.ts`) and only the body changes.

### Safe opening

`checkBody()` (`apps/web/src/lib/editor/roundtrip.ts`) parses the stored body with the editor's schema and writes it back. If the result differs in anything but line endings and the final newline, or an image address is not site-relative, the post opens in Markdown mode with a note, and the text is never loaded into the visual editor. Opening a post never reports a change; only an edit does. The corpus in `apps/web/src/lib/editor/corpus.ts` lists the supported and unsupported syntax and runs in CI. Tiptap's Markdown package is an early release, which is why the version is exact and that test exists. When you upgrade it, run the corpus and read the differences before accepting any.

| Supported (kept byte for byte when written as the editor writes it) | Opens in Markdown mode                                    |
| ------------------------------------------------------------------- | --------------------------------------------------------- |
| Paragraphs, soft and hard line breaks                               | Tables, raw HTML, footnotes, reference links, task lists  |
| `##` and `###` headings                                             | Heading 1 and headings 4 to 6                             |
| `**bold**`, `_italic_`, `` `code` ``, fenced code                   | Strikethrough, underline, horizontal rules                |
| Links (https, http, mailto) with an optional title                  | `*italic*` with asterisks (the editor writes underscores) |
| Bulleted (`-`) and numbered lists, nested                           | Images with an outside address                            |
| Quotes, images from the library                                     |                                                           |

### Images

Images are inserted only from the file library, with required alt text, as `/blog/<app>/<file>`. Pasted or dropped images and images from other websites are refused with a message to upload the file first. An image without alt text is still reported by the post checks before saving.

### Keyboard and screen readers

- The toolbar is one tab stop. Left, Right, Home and End move between buttons; every button has a name and `aria-pressed` for its state.
- The text area is a labelled multi-line text box. Ctrl or Command with B and I work.
- Press Alt and F10 to jump from the text to the toolbar (Shift+Tab does that too, except inside a list, where it lifts the item). Press Escape, then Tab, to leave the text area (Escape moves focus to a hidden stop right after it; Shift+Tab returns).
- Members without the write permission see the text read-only with no toolbar.

### For the AI writing help (group 6)

`BodyEditor` (`apps/web/src/components/posts/rich-editor.tsx`) takes a `toolbarExtra` node that is drawn at the end of the visual toolbar, and its ref (`BodyEditorHandle`) offers `getSelectedText()`, `replaceSelection(markdown)` and `focus()`, in both modes. The composer's `PlainTextField` has the same handle and an `actions` slot under the text box.

## Writing skills

The instructions of a writing skill are written in `MarkdownField` (`apps/web/src/components/editor/markdown-field.tsx`), a text area that works like GitHub's comment editor. The text is saved and sent to the AI exactly as typed; a button only writes the marks.

- "Write" and "Preview" are tabs. The text area stays on the page while the preview shows, so its caret and undo steps are kept.
- A button marks the selection, or the word the caret is in, and takes the marks off when they are there. Enter continues a list and ends it on an empty item. An address pasted over selected words makes a link.
- Shortcuts, with Command on a Mac and Ctrl elsewhere: B bold, I italic, E code, K link, Shift+7 numbered list, Shift+8 bulleted list, Shift+. quote, Shift+L task list, Shift+P preview and back. Inside the text, K makes a link and does not open the page search. The tooltips name them.
- The preview (`packages/core/src/plan/skill-text.ts`) shows HTML as text and never runs it, and a picture as a link, so opening it loads nothing from another website.
- Undo and redo come from `use-text-history.ts`, which the social composer uses too.

## Social composer

The composer text box is a native text area wrapped by `PlainTextField`. Whatever is pasted is reduced to its plain text and odd characters are removed; there is no bold or link markup. The per-network previews and limit checks read the same string, so the preview is the text that is posted.
