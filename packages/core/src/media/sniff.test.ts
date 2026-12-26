import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sniffFile } from "./sniff";
import { jpegWithGps, tinyMp4 } from "./testing";

const png = () =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: "#0a0" } })
    .png()
    .toBuffer();

describe("sniffFile", () => {
  it("reads the real type of images and video from their contents", async () => {
    expect(await sniffFile(await png())).toMatchObject({ kind: "image", mime: "image/png", ext: "png" });
    expect(await sniffFile(await jpegWithGps())).toMatchObject({ mime: "image/jpeg", ext: "jpg" });
    const webp = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#00a" } })
      .webp()
      .toBuffer();
    expect(await sniffFile(webp)).toMatchObject({ mime: "image/webp" });
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#00a" } })
      .gif()
      .toBuffer();
    expect(await sniffFile(gif)).toMatchObject({ mime: "image/gif" });
    expect(await sniffFile(tinyMp4({ seconds: 3 }))).toMatchObject({ kind: "video", mime: "video/mp4" });
  });

  it.each([
    ["a script address in character references", '<a href="&#106;avascript:alert(1)"><text>x</text></a>'],
    ["the same in hexadecimal, split by a tab", '<a href="java&#x9;script:alert(1)"><text>x</text></a>'],
    ["the same behind leading zeros", '<a href="&#00000000000106;avascript:alert(1)"><text>x</text></a>'],
    ["an outside picture in character references", '<image href="&#104;ttps://evil.example/a.png"/>'],
    ["a stylesheet of its own", "", '<?xml-stylesheet type="text/xsl" href="https://evil.example/a.xsl"?>'],
    ["a stylesheet after the root begins", '<?xml-stylesheet href="https://evil.example/a.css"?>'],
  ])("refuses an SVG with %s", async (_name, inside, before = "") => {
    const svg = `${before}<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">${inside}</svg>`;
    expect(await sniffFile(Buffer.from(svg))).toBeNull();
  });

  it("accepts a plain SVG", async () => {
    const svg = Buffer.from(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>',
    );
    expect(await sniffFile(svg)).toMatchObject({ kind: "image", mime: "image/svg+xml", ext: "svg" });
  });

  it("rejects an executable renamed to photo.jpg: the name plays no part", async () => {
    const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 1)]);
    expect(await sniffFile(exe)).toBeNull();
    expect(await sniffFile(Buffer.from("#!/bin/sh\necho hi\n"))).toBeNull();
    expect(await sniffFile(Buffer.alloc(0))).toBeNull();
  });

  it("rejects unsupported media that file-type does recognise, such as PDF and ZIP", async () => {
    expect(await sniffFile(Buffer.from("%PDF-1.7\n1 0 obj\n"))).toBeNull();
    expect(await sniffFile(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it.each([
    ["script element", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
    [
      "script element with a prefix",
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
    ],
    ["event attribute", '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'],
    [
      "javascript link",
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>',
    ],
    ["foreignObject", '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>'],
    [
      "external entity",
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>',
    ],
    [
      "external image",
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a.png"/></svg>',
    ],
  ])("rejects an SVG with %s", async (_name, text) => {
    expect(await sniffFile(Buffer.from(text))).toBeNull();
  });

  it("does not treat HTML as an SVG", async () => {
    expect(await sniffFile(Buffer.from("<html><body><svg></svg></body></html>"))).toBeNull();
  });
});
