import sharp from "sharp";

/** Refused before it is decoded: a small file can unpack to a picture that fills the memory. */
const MAX_PIXELS = 50_000_000;

/** A small square without the camera's data about when and where. Throws when the bytes cannot be read as a picture. */
export const squarePicture = (input: Buffer, size: number): Promise<Buffer> =>
  sharp(input, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize(size, size, { fit: "cover" })
    .webp({ quality: 85 })
    .toBuffer();
