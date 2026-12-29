# The post editors

## Blog posts: how the page is arranged

The page fills the window under the Studio's header, in the arrangement of the WordPress block editor:

- A bar on top: back to the posts, the saved title, the status, what the autosave did, Write and Preview, and "Save to GitHub".
- The title and the text on a plain page, without boxes. The formatting buttons stay above the text while it scrolls.
- The settings in a column on the right from 48rem of content width, in panels divided by lines: Status, Review, Cover image, Website, Also publish on, History, Delete. Each one folds with its heading (`components/posts/fold.tsx`). History and Delete start closed; the others start open, and what a member folds stays folded in that browser. A folded section opens by itself when a field in it is missing on Save, when publishing failed (Status), and when the post waits for the member's decision or was sent back with a note (Review). For posts kept on GitHub, which are on one website, the panel Website is called Details. The text and the settings scroll on their own. On narrower screens the settings follow below the text, in the same order.

The Status panel publishes ("Publish"), schedules, takes a published post back ("Switch to draft") and links to it on the site ("View post"). The link shows only for a published post whose address on the site is known.

- "Write" and "Preview" switch the text column at every width. The text area stays on the page, hidden, while the preview shows, so nothing typed is lost by switching.
- Nothing says what is missing until the member presses a button that saves to GitHub: "Save to GitHub", "Send for review", "Publish" or "Schedule". The character count of the description always shows.
- That press shows every error at its field, the list "Fix before saving to GitHub" and how many things are missing, moves focus to the first field with a problem and sends nothing. The messages then follow the text until a save works. The server checks the same rules again.
- What is typed is stored 3 seconds later, up to 400,000 characters of text. Leaving earlier stores it too. With more than about 60 KB of text the browser asks first, because it needs a moment to send that.
- "Website" has the main website, and below it the category, tags, date and link the post has there. Another main website brings its own categories: the post keeps its category when that website has it too. "Add new category" stands under the list for members with `blog.categories` (Owners, Admins and Editors at the start); the new one is chosen at once.
- Status ends with "Author". Members with `blog.publish` choose from the active members who may write for the main website; others read the name. It is stored at once, not with the text.
- "Also publish on" lists the other websites the member may write for, when posts are kept in the Studio and there are any. A ticked one gets the same text, with its own category, tags, date and permalink.
- The SEO title, tags and canonical address are not sent to every site. Each of those fields says so when it is the case.

### The SEO box

Below the text, in the arrangement of Rank Math: a score, and the tabs General, Advanced and Social.

- General has the search result preview, "Edit snippet" (SEO title, permalink and description, open by itself while there is no description), the focus keyword and the checks in four groups. Advanced has the canonical address. Social shows a shared link from the cover, title and description.
- The score is worked out in the browser from the post's own text (`packages/core/src/blog/seo-score.ts`). The points of all checks add up to 100. It is a checklist and no promise of a rank; nothing is sent anywhere.
- The focus keyword is stored with the post and stays in the Studio. No website gets it and it is not in the file on GitHub.
- Saving with a problem in one of these fields opens the tab and the snippet it stands in.

## Blog posts: visual editor and Markdown mode

The post body opens in a visual editor (Tiptap, pinned at 3.35.3) when the stored Markdown can be shown without changing it. The editor offers what the toolbar offers: headings 2 and 3, bold, italic, link, bulleted and numbered lists, quote, code, images from the file library and tables. It reads and writes Markdown only. The title, description, date, cover, slug and the Studio-only fields are separate form fields and are never part of the body, so the file saved to GitHub keeps the six site fields (`packages/github/src/frontmatter.ts`) and only the body changes.

### Safe opening

`checkBody()` (`apps/web/src/lib/editor/roundtrip.ts`) parses the stored body with the editor's schema and writes it back. If the result differs in anything but line endings and the final newline, or an image address is not site-relative, the post opens in Markdown mode with a note that names the part, such as a footnote (`unsupportedPart()` in `apps/web/src/lib/editor/unsupported-part.ts`), and the text is never loaded into the visual editor. Opening a post never reports a change; only an edit does. The corpus in `apps/web/src/lib/editor/corpus.ts` lists the supported and unsupported syntax and runs in CI. Tiptap's Markdown package is an early release, which is why the version is exact and that test exists. When you upgrade it, run the corpus and read the differences before accepting any.

| Supported (kept byte for byte when written as the editor writes it) | Opens in Markdown mode                                    |
| ------------------------------------------------------------------- | --------------------------------------------------------- |
| Paragraphs, soft and hard line breaks                               | Raw HTML, footnotes, reference links, task lists          |
| `##` and `###` headings                                             | Heading 1 and headings 4 to 6                             |
| `**bold**`, `_italic_`, `` `code` ``, fenced code                   | Strikethrough, underline, horizontal rules                |
| Links (https, http, mailto) with an optional title, and options     | `*italic*` with asterisks (the editor writes underscores) |
| Bulleted (`-`) and numbered lists, nested                           | Images with an outside address                            |
| Quotes, images from the library                                     | Images, HTML or strikethrough in a table cell             |
| Tables with one line of text per cell, with column alignment        | Rows with more cells than the header                      |

### Tables

"Insert table" adds a table with a header row, two rows and two columns after the block the caret is in. While the caret is in a table the same button is "Edit table" and opens a menu: add a row below, add a column on either side, delete the row, the column or the table. The header row and the last column cannot be deleted, because a Markdown table needs both.

- A table that nobody edits is written back exactly as it was stored, spacing included. An edited table is written in the plain form `| a | b |`, and only that table changes (`apps/web/src/lib/editor/table.ts`).
- A cell holds one line of text with bold, italic, links and code. The buttons for anything else are off there, and a line break pasted into a cell becomes a space: Markdown has no line break in a cell, and the site shows `<br>` as text.
- Tab and Shift+Tab move between cells, and Tab in the last cell adds a row. Enter goes to the cell below, and out of the table from the last row.
- In Markdown mode the button adds an empty table and selects its first heading.

### Links

The link button asks for the address and four options: open in a new tab, Nofollow, Sponsored and UGC. They can be combined.

- A link with an option is kept as `<a href="..." target="_blank" rel="noopener nofollow">text</a>`, and one without stays `[text](https://example.com)`. Only `packages/core/src/blog/link-options.ts` reads and writes the tag. It can be typed in Markdown mode too.
- Read are `href`, `title`, `target="_blank"` and `rel` with noopener, noreferrer, nofollow, sponsored and ugc. A tag with anything else is raw HTML: shown as text, and the post opens in Markdown mode. So does a tag written in another order than the editor's, but it works on the website.
- A link pasted from another page has no options, because most pages open every link in a new tab.
- Ideas in the content plan have no options, a text drafted for a post has them.

### Images

Images are inserted only from the file library, with required alt text, as `/blog/<app>/<file>`. Pasted or dropped images and images from other websites are refused with a message to upload the file first. An image without alt text is still reported by the post checks before saving.

### Keyboard and screen readers

- The toolbar is one tab stop. Left, Right, Home and End move between buttons; every button has a name and `aria-pressed` for its state.
- The text area is a labelled multi-line text box. Ctrl or Command with B and I work.
- Press Alt and F10 to jump from the text to the toolbar (Shift+Tab does that too, except inside a list, where it lifts the item). Press Escape, then Tab, to leave the text area (Escape moves focus to a hidden stop right after it; Shift+Tab returns).
- Members without the write permission see the text read-only with no toolbar.

### For the AI writing help (group 6)

`BodyEditor` (`apps/web/src/components/posts/rich-editor.tsx`) takes a `toolbarExtra` node that is drawn at the end of the visual toolbar, and its ref (`BodyEditorHandle`) offers `getSelectedText()`, `replaceSelection(markdown)` and `focus()`, in both modes. `PlainTextField` on the Content plan has the same handle and an `actions` slot under the text box, and the social composer's `PostText` has the handle too.

## Writing skills

The instructions of a writing skill are written in `MarkdownField` (`apps/web/src/components/editor/markdown-field.tsx`), a text area that works like GitHub's comment editor. The text is saved and sent to the AI exactly as typed; a button only writes the marks.

- "Write" and "Preview" are tabs. The text area stays on the page while the preview shows, so its caret and undo steps are kept.
- A button marks the selection, or the word the caret is in, and takes the marks off when they are there. Enter continues a list and ends it on an empty item. An address pasted over selected words makes a link.
- Shortcuts, with Command on a Mac and Ctrl elsewhere: B bold, I italic, E code, K link, Shift+7 numbered list, Shift+8 bulleted list, Shift+. quote, Shift+L task list, Shift+P preview and back. Inside the text, K makes a link and does not open the page search. The tooltips name them.
- The preview (`packages/core/src/plan/skill-text.ts`) shows HTML as text and never runs it, and a picture as a link, so opening it loads nothing from another website.
- Undo and redo come from `use-text-history.ts`, which the social composer uses too.

## Social composer

The composer (`apps/web/src/components/compose/composer.tsx`) is one sheet with the previews beside it, on a phone two tabs.

- `PostText` is a native text area that grows with its text. A layer behind it marks what is longer than a network allows. Whatever is pasted is reduced to its plain text and odd characters are removed; there is no bold or link markup.
- Each preview (`previews.tsx`) is an editor of its own: typing in it makes that network's version, and "Use the shared text" takes it back. Limits, problems and previews read the same string that is sent (`publishing/compose.ts` in `packages/networks`).
- `draft.ts` holds the draft and every change to it as plain functions. `composer.tsx` saves it 1.2 seconds after the last change, with the revision it has read; a 409 means that somebody else changed the draft, and the person chooses.
- A version can hold `leaveOut` (files that this network does not get) and, for X, `thread` (the texts after the first post).
