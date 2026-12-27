const LONGEST = 60;

/** A text as the name of its idea or social post in the activity log: one line, at most 60 characters, whole words. */
export function shortLabel(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  if (line.length <= LONGEST) return line;
  const room = LONGEST - 3;
  const lastSpace = line.lastIndexOf(" ", room);
  // A text without a space near the end is cut inside its word, but not inside an emoji.
  const cut = lastSpace > room / 2 ? lastSpace : room;
  return `${line
    .slice(0, cut)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd()}...`;
}
