import sharp from "sharp";
import { BLOG_IMAGE_HEIGHT, BLOG_IMAGE_MAX_BYTES, BLOG_IMAGE_WIDTH } from "./limits";

export type BlogCrop = "cover" | "fit";
export type BlogPosition = "centre" | "top" | "bottom" | "left" | "right";

const GRAVITY: Record<BlogPosition, number> = {
  centre: sharp.gravity.centre,
  top: sharp.gravity.north,
  bottom: sharp.gravity.south,
  left: sharp.gravity.west,
  right: sharp.gravity.east,
};

export const BLOG_POSITIONS = Object.keys(GRAVITY) as BlogPosition[];

export type BlogResizeOptions = { crop: BlogCrop; position?: BlogPosition };
export type BlogResized = { bytes: Buffer; width: number; height: number; mime: "image/jpeg" | "image/webp" };

const QUALITIES = [86, 78, 70, 62, 54, 46, 38];

/**
 * A copy of a photo that fits the site's 1 MB rule. "cover" crops to exactly 1600 by 900 around the
 * chosen position; "fit" keeps the whole picture and its shape inside 1600 by 900. Quality is lowered
 * step by step, then the size, until the file fits. Images with transparency become WebP, others JPEG.
 */
export async function resizeForBlog(input: Buffer, options: BlogResizeOptions): Promise<BlogResized> {
  const meta = await sharp(input).metadata();
  const alpha = Boolean(meta.hasAlpha);
  const mime = alpha ? "image/webp" : "image/jpeg";
  let scale = 1;
  for (let attempt = 0; attempt < 8; attempt++) {
    const width = Math.round(BLOG_IMAGE_WIDTH * scale);
    const height = Math.round(BLOG_IMAGE_HEIGHT * scale);
    for (const quality of QUALITIES) {
      let pipeline = sharp(input).rotate();
      pipeline =
        options.crop === "cover"
          ? pipeline.resize({ width, height, fit: "cover", position: GRAVITY[options.position ?? "centre"] })
          : pipeline.resize({ width, height, fit: "inside" });
      pipeline = alpha ? pipeline.webp({ quality }) : pipeline.jpeg({ quality, mozjpeg: true });
      const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
      if (data.length <= BLOG_IMAGE_MAX_BYTES)
        return { bytes: data, width: info.width, height: info.height, mime };
    }
    scale *= 0.85;
  }
  throw new Error("The image could not be made small enough");
}

export { blogImageProblems, type BlogProblem } from "./blog-rules";
