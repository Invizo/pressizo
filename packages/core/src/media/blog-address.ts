import type { media } from "../db/schema";
import { imageFolderUrl, type SiteProfile } from "../site/profile";
import { blogImageProblems } from "./blog-rules";
import { blogFileName } from "./names";

/**
 * The address a blog post uses for a picture, or null when the site cannot show this kind of file there. For a file
 * that every app shares it holds "{app}", for the app of the post.
 */
export const blogAddressOf = (
  site: SiteProfile | null,
  row: Pick<
    typeof media.$inferSelect,
    "id" | "fileName" | "mimeType" | "sizeBytes" | "description" | "appSlug"
  >,
): string | null =>
  !site || blogImageProblems(row).some((p) => p.code === "not_image")
    ? null
    : `${row.appSlug ? imageFolderUrl(site, row.appSlug) : `${site.imageUrl}/`}${blogFileName(row)}`;
