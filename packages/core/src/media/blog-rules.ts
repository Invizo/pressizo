import { BLOG_IMAGE_MAX_BYTES } from "./limits";
import { MEDIA_MESSAGES } from "./messages";

/** The site's image rules, without any image library, so the editor in the browser can use them too. */
export type BlogProblem = { code: "not_image" | "too_large" | "no_description"; message: string };

/** What stops a library file from being used in a blog post (the site's own rules). */
export function blogImageProblems(file: {
  mimeType: string;
  sizeBytes: number;
  description: string;
}): BlogProblem[] {
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimeType)) {
    return [{ code: "not_image", message: MEDIA_MESSAGES.blogNotImage }];
  }
  const problems: BlogProblem[] = [];
  if (file.sizeBytes > BLOG_IMAGE_MAX_BYTES) {
    problems.push({ code: "too_large", message: MEDIA_MESSAGES.blogTooLarge(file.sizeBytes) });
  }
  if (!file.description.trim())
    problems.push({ code: "no_description", message: MEDIA_MESSAGES.blogNeedsDescription });
  return problems;
}
