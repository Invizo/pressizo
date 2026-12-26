export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
/** Width times height, all frames of an animation together: a small file can unpack to one that fills the memory. */
export const MAX_IMAGE_PIXELS = 120_000_000;
/** The site's rule for images in blog posts (`MAX_IMAGE_BYTES` in the site's blog-images.ts). */
export const BLOG_IMAGE_MAX_BYTES = 1024 * 1024;
export const BLOG_IMAGE_WIDTH = 1600;
export const BLOG_IMAGE_HEIGHT = 900;
/** How long a link for a member's browser lasts. Networks that fetch media by URL get a link for 1 hour. */
export const VIEW_LINK_SECONDS = 15 * 60;
export const FETCH_LINK_SECONDS = 60 * 60;
export const DESCRIPTION_MAX = 500;
