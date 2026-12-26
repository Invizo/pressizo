import { readText } from "../net/body";

/**
 * Reads a JSON object body up to 250,000 characters (the text and the answers of a chat may be 80,000, and line breaks
 * and quotation marks count twice). Anything else gives {}.
 */
export async function readJsonBodyLarge(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await readText(request, 250_000);
    if (text === null) return {};
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
