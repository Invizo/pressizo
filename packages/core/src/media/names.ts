import { slugFromName } from "./slug";

export const extFromName = (name: string): string =>
  /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? "";

/** A readable, safe file name for display: no path, no control characters, at most 120 characters. */
export function cleanDisplayName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (cleaned || "file").slice(-120);
}

/**
 * The file name a blog image has in the repository: the uploaded name made safe, plus the start of
 * the file's id so two uploads with one name never collide. The same function finds where an image is used.
 */
export function blogFileName(media: { id: string; fileName: string; mimeType: string }): string {
  const ext =
    media.mimeType === "image/jpeg" ? "jpg" : (media.mimeType.split("/")[1]?.replace("+xml", "") ?? "bin");
  const stem = slugFromName(media.fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "")) || "image";
  return `${stem.slice(0, 60)}-${media.id.replace(/-/g, "").slice(0, 8)}.${ext}`;
}
