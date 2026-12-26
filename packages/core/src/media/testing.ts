import sharp from "sharp";

/** A JPEG with camera make and GPS coordinates in its EXIF block. */
export async function jpegWithGps(width = 64, height = 48): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#cc3333" } })
    .jpeg()
    .withExif({
      IFD0: { Make: "TestPhone" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "51/1 30/1 0/1",
        GPSLongitudeRef: "W",
        GPSLongitude: "0/1 7/1 0/1",
      },
    })
    .toBuffer();
}

/** A noisy photo-like PNG: random pixels do not compress, so it is large for its size. */
export async function noisyImage(
  width: number,
  height: number,
  format: "jpeg" | "png" = "jpeg",
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 12345;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    raw[i] = seed >>> 24;
  }
  const img = sharp(raw, { raw: { width, height, channels: 3 } });
  return format === "jpeg" ? img.jpeg({ quality: 95 }).toBuffer() : img.png().toBuffer();
}

const box = (type: string, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};

/**
 * A tiny but structurally valid MP4: ftyp, moov (mvhd, a video track, optional GPS atom) and mdat.
 * It is not playable; it has what the Studio reads (brand, duration, size, location atom).
 */
export function tinyMp4(options: {
  seconds: number;
  width?: number;
  height?: number;
  gps?: boolean;
}): Buffer {
  const timescale = 1000;
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(timescale, 12);
  mvhd.writeUInt32BE(Math.round(options.seconds * timescale), 16);
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(3, 0); // version 0, flags enabled+in movie
  tkhd.writeUInt32BE((options.width ?? 1280) * 65536, 76);
  tkhd.writeUInt32BE((options.height ?? 720) * 65536, 80);
  const ftyp = box("ftyp", Buffer.from("isom"), Buffer.alloc(4), Buffer.from("isomiso2mp41"));
  const gps = options.gps
    ? box("udta", box("\u00a9xyz", Buffer.from("\u0000\u0012\u0015\u0000+51.5007-000.1246/", "latin1")))
    : Buffer.alloc(0);
  const moov = box("moov", box("mvhd", mvhd), box("trak", box("tkhd", tkhd)), gps);
  return Buffer.concat([ftyp, moov, box("mdat", Buffer.from("video data"))]);
}

/** A small valid PNG. */
export const smallPng = (): Promise<Buffer> =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: "#2a7f62" } })
    .png()
    .toBuffer();
