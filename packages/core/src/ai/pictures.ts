import sharp from "sharp";
import { MAX_IMAGE_PIXELS } from "../media/limits";
import type { AgentPicture } from "./provider";

/** Services scale a picture down to about this themselves, so more would only make the request larger. */
const EDGE = 1300;

/** A picture of the library as a model gets it: small, still, and in a format every service reads. */
export async function pictureForModel(bytes: Buffer): Promise<AgentPicture> {
  const data = await sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .resize({ width: EDGE, height: EDGE, fit: "inside", withoutEnlargement: true })
    // JPEG has no transparency, and black would hide the dark lines of a logo.
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 82 })
    .toBuffer();
  return { mime: "image/jpeg", data: data.toString("base64") };
}
