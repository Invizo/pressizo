/** Reads a writing skill from a text file, such as a SKILL.md. No server imports: the browser reads the file. */
export function parseSkillFile(fileName: string, content: string): { name: string; instructions: string } {
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  const named = front && /^name:\s*(.+)$/m.exec(front[1]!);
  const fromFile = fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return {
    name: (named ? named[1]!.trim().replace(/^(["'])(.*)\1$/, "$2") : fromFile).trim(),
    instructions: (front ? text.slice(front[0].length) : text).trim(),
  };
}
