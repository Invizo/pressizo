/**
 * An outline of a post, and a list of suggested ideas, as AI answers them (PLAN_INSTRUCTION.*_outline and idea_list)
 * and as they are kept in an idea. No server imports: the browser uses it.
 */
export type OutlinePoint = { heading: string; note: string };

/** The line that starts an outline inside the text of an idea. */
const MARK = "**Outline**";
/** Most points an outline can have, and most ideas one answer can bring. */
export const OUTLINE_MAX = 20;
/** The longest text an idea can hold, with its outline. */
export const IDEA_TEXT_MAX = 2000;
const IDEAS_MAX = 20;

const plain = (value: string) =>
  value
    .replaceAll("**", "")
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim();

function linesOf(answer: string): string[] {
  const text = answer.replace(/\r\n/g, "\n").trim();
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(text);
  return (fenced ? fenced[1]! : text)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** A heading, a numbered line, a bullet or a bold line starts a new point. */
const STARTS = /^(?:#{1,6}\s+|\d{1,2}[.)]\s+|[-*•]\s+)(.+)$/;
const BOLD = /^\*\*(.+?)\*\*:?\s*(.*)$/;

/** "Heading: note" on one line. Without a colon and a space the whole line is the heading. */
function splitPoint(value: string): OutlinePoint {
  const bold = BOLD.exec(value);
  if (bold) return { heading: plain(bold[1]!.replace(/:$/, "")), note: plain(bold[2]!.replace(/^:\s*/, "")) };
  const at = value.indexOf(": ");
  return at > 0
    ? { heading: plain(value.slice(0, at)), note: plain(value.slice(at + 2)) }
    : { heading: plain(value.replace(/:$/, "")), note: "" };
}

/** Reads the headings and their notes from an answer. Lines before the first heading are left out. */
export function parseOutline(answer: string): OutlinePoint[] {
  const points: OutlinePoint[] = [];
  let underHeading = false;
  for (const line of linesOf(answer)) {
    const start = STARTS.exec(line);
    const last = points.at(-1);
    // Bullets under a "## Heading" are its notes, not points of their own.
    if (start && !(underHeading && /^[-*•]\s/.test(line))) {
      underHeading = line.startsWith("#");
      // A heading may hold a colon of its own ("Labels: small or large"), its note is on the next line.
      points.push(underHeading ? { heading: plain(start[1]!), note: "" } : splitPoint(start[1]!));
    } else if (!start && BOLD.test(line)) {
      underHeading = false;
      points.push(splitPoint(line));
    } else if (last) last.note = [last.note, plain(start ? start[1]! : line)].filter(Boolean).join(" ");
  }
  return points.filter((p) => p.heading).slice(0, OUTLINE_MAX);
}

/** An outline as the Markdown an idea can hold: a bullet for each point. */
export const outlineText = (points: readonly OutlinePoint[]): string =>
  [
    MARK,
    "",
    ...points
      .map((p) => ({ heading: plain(p.heading), note: p.note.replace(/\s+/g, " ").trim() }))
      .filter((p) => p.heading)
      .map((p) => `- **${p.heading}**${p.note ? `: ${p.note}` : ""}`),
  ].join("\n");

/** The text of an idea without its outline, and the outline when it has one. */
export function splitOutline(text: string): { idea: string; outline: OutlinePoint[] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findLastIndex((line) => line.trim() === MARK);
  if (at < 0) return { idea: text.trim(), outline: [] };
  return {
    idea: lines.slice(0, at).join("\n").trim(),
    outline: parseOutline(lines.slice(at + 1).join("\n")),
  };
}

/** The idea with this outline at its end, in place of an earlier one. */
export const withOutline = (text: string, points: readonly OutlinePoint[]): string =>
  [splitOutline(text).idea, points.some((p) => plain(p.heading)) ? outlineText(points) : ""]
    .filter(Boolean)
    .join("\n\n");

export type SuggestedIdea = { title: string; note: string };

/** Reads a list of ideas from an answer, each a title and a sentence. The same title counts once. */
export function parseIdeaList(answer: string): SuggestedIdea[] {
  const seen = new Set<string>();
  return parseOutline(answer)
    .map(({ heading, note }) => ({ title: heading, note }))
    .filter(({ title }) => {
      const key = title.toLowerCase();
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, IDEAS_MAX);
}
