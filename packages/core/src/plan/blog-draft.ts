/** The parts of a blog post an AI draft is asked for (PLAN_INSTRUCTION.blog_post). No server imports: the browser uses it. */
export type BlogDraft = { title: string; description: string; body: string };

const label = (name: string) => new RegExp(`^(?:\\*\\*)?${name}:(?:\\*\\*)?\\s*(.+)$`, "i");
const TITLE = label("Title");
const DESCRIPTION = label("Description");
const clean = (value: string) =>
  value
    // The title and description are plain text, so bold marks would show up as asterisks.
    .replaceAll("**", "")
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim();

/**
 * Splits an answer into title, description and text. Labels count only at the very start, so a post that mentions
 * "Title:" further down keeps it. Anything missing comes back empty and the person fills it in.
 */
export function parseBlogDraft(answer: string): BlogDraft {
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(answer.replace(/\r\n/g, "\n").trim());
  const lines = (fenced ? fenced[1]! : answer.replace(/\r\n/g, "\n").trim()).split("\n");
  const draft: BlogDraft = { title: "", description: "", body: "" };
  for (;;) {
    const line = lines[0]?.trim();
    if (line === undefined) break;
    const title = !draft.title && (TITLE.exec(line) ?? /^#\s+(.+)$/.exec(line));
    const description = !draft.description && DESCRIPTION.exec(line);
    if (title) draft.title = clean(title[1]!);
    else if (description) draft.description = clean(description[1]!);
    else if (line !== "") break;
    lines.shift();
  }
  draft.body = lines.join("\n").trim();
  return draft;
}
