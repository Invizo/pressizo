export type SchemaItem = Record<string, unknown>;
export type SchemaRead = { ok: true; items: SchemaItem[] } | { ok: false; message: string };

const SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
const NOT_JSON =
  "The schema markup is not valid JSON. Copy the whole code again, from the first { to the last }.";
const NOT_SCHEMA =
  'Every part of the schema markup needs "@context": "https://schema.org" and an "@type", such as "FAQPage".';

/** The JSON in it. Generators give it inside script tags, sometimes several of them. */
function partsOf(text: string): string[] {
  if (!text.startsWith("<")) return [text];
  const around = text.replace(SCRIPT, "").replace(/<!--[\s\S]*?-->/g, "");
  return around.trim() ? [text] : [...text.matchAll(SCRIPT)].map((m) => m[1]!);
}

function isSchema(value: unknown): value is SchemaItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const context = (value as SchemaItem)["@context"];
  return (
    context !== undefined &&
    /\bschema\.org\b/.test(JSON.stringify(context)) &&
    ("@type" in value || "@graph" in value)
  );
}

/**
 * The structured data (JSON-LD) a writer adds to a post for search engines, as data. The editor, the save and the website
 * API all read it here, so a website never gets a text that is not JSON.
 */
export function readSchemaMarkup(markup: string): SchemaRead {
  const text = markup.trim();
  if (!text) return { ok: true, items: [] };
  let values: unknown[];
  try {
    values = partsOf(text).map((part) => JSON.parse(part) as unknown);
  } catch {
    return { ok: false, message: NOT_JSON };
  }
  if (values.length === 0) return { ok: false, message: NOT_JSON };
  const items = values.flatMap((v) => (Array.isArray(v) && v.length > 0 ? (v as unknown[]) : [v]));
  return items.every(isSchema) ? { ok: true, items } : { ok: false, message: NOT_SCHEMA };
}
