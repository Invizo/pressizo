import { fileTypeFromBuffer } from "file-type";

export type Sniffed = {
  kind: "image" | "video";
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "image/svg+xml" | "video/mp4";
  ext: "jpg" | "png" | "webp" | "gif" | "svg" | "mp4";
};

const ALLOWED: Record<string, Sniffed> = {
  "image/jpeg": { kind: "image", mime: "image/jpeg", ext: "jpg" },
  "image/png": { kind: "image", mime: "image/png", ext: "png" },
  "image/webp": { kind: "image", mime: "image/webp", ext: "webp" },
  "image/gif": { kind: "image", mime: "image/gif", ext: "gif" },
  "video/mp4": { kind: "video", mime: "video/mp4", ext: "mp4" },
};

const SVG_TYPE: Sniffed = { kind: "image", mime: "image/svg+xml", ext: "svg" };

/** What makes an SVG able to run code or reach out. Any of these and the file is refused. */
const SVG_ACTIVE = [
  // An element may carry a namespace prefix, as in <s:script>.
  /<(?:[^\s<>/:]+:)?(?:script|foreignObject|iframe|embed|object)[\s>/]/i,
  /<!ENTITY/i,
  /<\?xml-stylesheet/i,
  /\son[a-z]+\s*=/i,
  /javascript\s*:/i,
  /data\s*:\s*text\/html/i,
  /<(?:[^\s<>/:]+:)?(?:image|use|feImage)\b[^>]*\b(?:xlink:)?href\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /url\(\s*["']?\s*(?:https?:)?\/\//i,
  /@import/i,
];

/** `&#106;` and `&#x6a;` as the characters they stand for. Named ones hold nothing that could hide an address. */
const resolveReferences = (text: string): string =>
  text.replace(/&#(?:x0*([0-9a-f]{1,6})|0*([0-9]{1,7}));/gi, (whole, hex: string, decimal: string) => {
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

function looksLikeSvg(bytes: Buffer): boolean {
  const head = bytes
    .subarray(0, 4096)
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (head.includes("\u0000")) return false;
  // Allow an XML declaration, comments and a doctype before the root element, nothing else.
  const rest = head
    .replace(/^<\?xml[^>]*\?>\s*/i, "")
    .replace(/^(?:<!--[\s\S]*?-->\s*)+/, "")
    .replace(/^<!DOCTYPE\s+svg[^>[]*(?:\[[\s\S]*?\])?>\s*/i, "");
  return /^<svg[\s>]/i.test(rest);
}

/**
 * The real type of a file, from its contents and never its name. Returns null for anything
 * that is not a supported image or video, and for an SVG that holds scripts or outside links.
 */
export async function sniffFile(bytes: Buffer): Promise<Sniffed | null> {
  if (bytes.length === 0) return null;
  const found = await fileTypeFromBuffer(bytes);
  // file-type names an XML prolog "application/xml"; an SVG may start that way, so it is checked below.
  if (found && found.mime !== "application/xml") return ALLOWED[found.mime] ?? null;
  if (!looksLikeSvg(bytes)) return null;
  const text = bytes.toString("utf8");
  // As a browser reads it: references resolved, and without the tabs and line breaks it drops from an address.
  const read = resolveReferences(text);
  const forms = [text, read, read.replace(/[\t\r\n]/g, "")];
  return SVG_ACTIVE.some((re) => forms.some((form) => re.test(form))) ? null : SVG_TYPE;
}
