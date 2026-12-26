import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { BLOG_IMAGE_MAX_BYTES } from "./limits";
import { blogImageProblems, resizeForBlog } from "./blog";

/** 2400 x 1600 (3:2): red band on the top 250 rows, blue band on the bottom 250, noise between. */
async function bandedPhoto(): Promise<Buffer> {
  const w = 2400;
  const h = 1600;
  const raw = Buffer.alloc(w * h * 3);
  let seed = 7;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (y < 250) raw.set([220, 20, 20], i);
      else if (y >= h - 250) raw.set([20, 20, 220], i);
      else {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        raw[i] = seed >>> 24;
        raw[i + 1] = (seed >>> 16) & 255;
        raw[i + 2] = (seed >>> 8) & 255;
      }
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .jpeg({ quality: 97 })
    .toBuffer();
}

const edgeRow = async (img: Buffer, which: "top" | "bottom") => {
  const meta = await sharp(img).metadata();
  const row = await sharp(img)
    .extract({ left: 0, top: which === "top" ? 0 : meta.height! - 1, width: meta.width!, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer();
  let r = 0;
  let b = 0;
  for (let i = 0; i < row.length; i += 3) {
    r += row[i]!;
    b += row[i + 2]!;
  }
  return { r: r / (row.length / 3), b: b / (row.length / 3) };
};

// Image encoding is CPU work: 5 s is enough on a quiet machine and too short when Docker builds run beside it.
describe("resizeForBlog", { timeout: 30_000 }, () => {
  it("turns a 3 MB photo into a copy under 1 MB at 1600 by 900 when cropped", async () => {
    const source = await bandedPhoto();
    expect(source.length).toBeGreaterThan(3_000_000);
    const out = await resizeForBlog(source, { crop: "cover", position: "centre" });
    expect(out.bytes.length).toBeLessThanOrEqual(BLOG_IMAGE_MAX_BYTES);
    expect([out.width, out.height]).toEqual([1600, 900]);
    expect(out.mime).toBe("image/jpeg");
    const meta = await sharp(out.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([1600, 900]);
  });

  it("keeps the crop the member chose: top keeps the red band, bottom keeps the blue band", async () => {
    const source = await bandedPhoto();
    const top = await resizeForBlog(source, { crop: "cover", position: "top" });
    const bottom = await resizeForBlog(source, { crop: "cover", position: "bottom" });
    const t = await edgeRow(top.bytes, "top");
    expect(t.r).toBeGreaterThan(t.b + 60);
    const bb = await edgeRow(bottom.bytes, "bottom");
    expect(bb.b).toBeGreaterThan(bb.r + 60);
    // and the opposite edge is the noisy middle, not a band
    const tb = await edgeRow(top.bytes, "bottom");
    expect(Math.abs(tb.r - tb.b)).toBeLessThan(60);
  });

  it("keeps the whole picture and its shape when fit is chosen", async () => {
    const out = await resizeForBlog(await bandedPhoto(), { crop: "fit" });
    expect([out.width, out.height]).toEqual([1350, 900]);
    expect(out.bytes.length).toBeLessThanOrEqual(BLOG_IMAGE_MAX_BYTES);
    const t = await edgeRow(out.bytes, "top");
    const b = await edgeRow(out.bytes, "bottom");
    expect(t.r).toBeGreaterThan(t.b + 60);
    expect(b.b).toBeGreaterThan(b.r + 60);
  });

  it("uses WebP for an image with transparency so it stays transparent", async () => {
    const raw = Buffer.alloc(2000 * 1200 * 4);
    let seed = 3;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      raw[i] = i % 4 === 3 ? (seed >>> 24 > 200 ? 0 : 255) : seed >>> 24;
    }
    const png = await sharp(raw, { raw: { width: 2000, height: 1200, channels: 4 } })
      .png()
      .toBuffer();
    const out = await resizeForBlog(png, { crop: "fit" });
    expect(out.mime).toBe("image/webp");
    expect((await sharp(out.bytes).metadata()).hasAlpha).toBe(true);
    expect(out.bytes.length).toBeLessThanOrEqual(BLOG_IMAGE_MAX_BYTES);
  });
});

describe("blogImageProblems", () => {
  const base = { mimeType: "image/jpeg", sizeBytes: 500_000, description: "A team photo" };
  it("passes an image under 1 MB with a description", () => {
    expect(blogImageProblems(base)).toEqual([]);
  });
  it("names each problem in plain words", () => {
    expect(blogImageProblems({ ...base, sizeBytes: 3_355_443 })).toEqual([
      expect.objectContaining({
        code: "too_large",
        message: "This image is 3.2 MB. Blog images must be 1 MB or less.",
      }),
    ]);
    expect(blogImageProblems({ ...base, description: "  " })).toEqual([
      expect.objectContaining({ code: "no_description" }),
    ]);
    expect(blogImageProblems({ ...base, mimeType: "video/mp4" })).toEqual([
      expect.objectContaining({ code: "not_image" }),
    ]);
  });
  it("accepts exactly 1 MB, as the site does", () => {
    expect(blogImageProblems({ ...base, sizeBytes: 1024 * 1024 })).toEqual([]);
  });
});
