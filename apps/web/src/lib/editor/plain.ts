/**
 * Text for a social post. Line breaks are the only structure: pasted formatting is dropped by taking the
 * plain text, then odd characters that word processors and web pages carry along are cleaned.
 */
export function plainText(input: string): string {
  return input
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .split("")
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c === 10 || c === 9 || (c > 31 && c !== 127);
    })
    .join("");
}
