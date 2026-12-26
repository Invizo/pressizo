/** A pasted key, made safe to place in a header: trimmed, no spaces or control characters, bounded length. */
export function cleanKey(raw: string): string | null {
  const key = raw.trim();
  if (key.length === 0 || key.length > 400) return null;
  for (const char of key) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  return key;
}

/**
 * A stored key the way its own person sees it on Settings: dots, and the last four characters to tell keys apart. A
 * short key shows dots only, because four characters would be too much of it.
 */
export const maskKey = (key: string): string => "•".repeat(12) + (key.length >= 20 ? key.slice(-4) : "");
