import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { readMp4, stripMp4Location } from "./mp4";
import { cleanFile } from "./process";
import { jpegWithGps, tinyMp4 } from "./testing";

describe("cleanFile", () => {
  it("removes GPS and camera data from a phone photo and keeps its size", async () => {
    const original = await jpegWithGps(80, 60);
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const out = await cleanFile(original, { kind: "image", mime: "image/jpeg", ext: "jpg" });
    const meta = await sharp(out.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(out.bytes.includes(Buffer.from("GPS"))).toBe(false);
    expect(out.bytes.includes(Buffer.from("TestPhone"))).toBe(false);
    expect([out.width, out.height]).toEqual([80, 60]);
  });

  it("applies the photo's rotation before dropping it", async () => {
    const tall = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#123" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const out = await cleanFile(tall, { kind: "image", mime: "image/jpeg", ext: "jpg" });
    expect([out.width, out.height]).toEqual([20, 40]);
  });

  it("does not unpack a small file into a picture that fills the memory", async () => {
    const bomb = await sharp({ create: { width: 15_000, height: 9_000, channels: 3, background: "#000" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.length).toBeLessThan(1_000_000);
    await expect(cleanFile(bomb, { kind: "image", mime: "image/png", ext: "png" })).rejects.toThrow(
      /pixel limit/,
    );
  });

  it("reads SVG size from its attributes and stores it unchanged", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"></svg>');
    const out = await cleanFile(svg, { kind: "image", mime: "image/svg+xml", ext: "svg" });
    expect(out.bytes.equals(svg)).toBe(true);
    expect([out.width, out.height]).toEqual([120, 80]);
  });

  it("removes the location atom from a video and reports its length and size", async () => {
    const original = tinyMp4({ seconds: 42.4, width: 1920, height: 1080, gps: true });
    expect(original.includes(Buffer.from("\u00a9xyz", "latin1"))).toBe(true);
    const out = await cleanFile(original, { kind: "video", mime: "video/mp4", ext: "mp4" });
    expect(out.bytes.length).toBe(original.length);
    expect(out.bytes.includes(Buffer.from("\u00a9xyz", "latin1"))).toBe(false);
    expect(out.bytes.includes(Buffer.from("+51.5007"))).toBe(false);
    expect(out.durationSeconds).toBe(42);
    expect([out.width, out.height]).toEqual([1920, 1080]);
  });
});

describe("mp4", () => {
  it("reads duration and dimensions", () => {
    expect(readMp4(tinyMp4({ seconds: 180, width: 640, height: 360 }))).toEqual({
      durationSeconds: 180,
      width: 640,
      height: 360,
    });
  });
  it("leaves a file without location data byte for byte the same", () => {
    const plain = tinyMp4({ seconds: 5 });
    expect(stripMp4Location(Buffer.from(plain)).equals(plain)).toBe(true);
  });
  it("returns null duration for a file it cannot read", () => {
    expect(readMp4(Buffer.from("not an mp4 at all, just text"))).toEqual({
      durationSeconds: null,
      width: null,
      height: null,
    });
  });
});
