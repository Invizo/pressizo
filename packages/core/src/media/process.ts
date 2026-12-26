import sharp from "sharp";
import { readMp4, stripMp4Location } from "./mp4";
import type { Sniffed } from "./sniff";
import { MAX_IMAGE_PIXELS } from "./limits";

export type CleanedFile = {
  bytes: Buffer;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
};

function svgSize(bytes: Buffer): { width: number | null; height: number | null } {
  const tag = bytes.toString("utf8", 0, 4096).match(/<svg\b[^>]*>/i)?.[0] ?? "";
  const num = (name: string): number | null => {
    const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9.]+)\\s*(?:px)?\\s*["']`, "i"));
    return m ? Math.round(Number(m[1])) : null;
  };
  const width = num("width");
  const height = num("height");
  if (width && height) return { width, height };
  const box = tag.match(/viewBox\s*=\s*["']\s*[-0-9.]+[\s,]+[-0-9.]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)/i);
  return box
    ? { width: Math.round(Number(box[1])), height: Math.round(Number(box[2])) }
    : { width: null, height: null };
}

/**
 * Makes the file safe to keep: photos are re-encoded without EXIF, GPS or camera data (the
 * photo's rotation is applied first so it still looks right), videos lose their location atoms.
 * The caller has already checked the real type.
 */
export async function cleanFile(input: Buffer, type: Sniffed): Promise<CleanedFile> {
  if (type.mime === "video/mp4") {
    const bytes = stripMp4Location(Buffer.from(input));
    return { bytes, ...readMp4(bytes) };
  }
  if (type.mime === "image/svg+xml") {
    return { bytes: input, ...svgSize(input), durationSeconds: null };
  }
  const animated = type.mime === "image/gif" || type.mime === "image/webp";
  let pipeline = sharp(input, { animated, limitInputPixels: MAX_IMAGE_PIXELS }).rotate();
  if (type.mime === "image/jpeg") pipeline = pipeline.jpeg({ quality: 92, mozjpeg: false });
  else if (type.mime === "image/png") pipeline = pipeline.png({ compressionLevel: 9 });
  else if (type.mime === "image/webp") pipeline = pipeline.webp({ quality: 92 });
  else pipeline = pipeline.gif();
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  // For an animation `info.height` is every frame stacked; the page height is the real one.
  const height = animated && info.pageHeight ? info.pageHeight : info.height;
  return { bytes: data, width: info.width, height, durationSeconds: null };
}
