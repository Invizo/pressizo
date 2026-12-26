import { describe, expect, it } from "vitest";
import { checkComposition, cleanLink, overflowIndex, textFor } from "./compose";

const base = { link: null, variants: {}, media: [] as never[] };
const image = {
  name: "a.jpg",
  mimeType: "image/jpeg",
  sizeBytes: 100_000,
  width: 1080,
  height: 1080,
  durationSeconds: null,
};

describe("composer checks", () => {
  it("313 characters on X: counter, message and the part over the limit", () => {
    const text = "a".repeat(313);
    const r = checkComposition({ ...base, networks: ["x"], mainText: text });
    const x = r.byNetwork.x!;
    expect([x.count, x.max, x.over]).toEqual([313, 280, true]);
    expect(x.problems).toEqual(["X allows 280 characters. This is 313."]);
    expect(x.overflowFrom).toBe(280);
    expect(r.ok).toBe(false);
  });

  it("counts a 60 character link as 23 on X (250 + space + 23 = 274)", () => {
    const link = `https://example.com/${"p".repeat(40)}`;
    expect(link.length).toBe(60);
    const r = checkComposition({ ...base, networks: ["x"], mainText: "a".repeat(250), link });
    expect(r.byNetwork.x!.count).toBe(274);
    expect(r.ok).toBe(true);
  });

  it("an X version overrides the main text only for X", () => {
    const variants = { x: { text: "b".repeat(250) } };
    const r = checkComposition({
      ...base,
      networks: ["x", "linkedin"],
      mainText: "a".repeat(600),
      variants,
    });
    expect(r.byNetwork.x!.text).toHaveLength(250);
    expect(r.byNetwork.linkedin!.text).toHaveLength(600);
    expect(r.byNetwork.x!.usesVariant).toBe(true);
    expect(r.ok).toBe(true);
    expect(textFor("linkedin", "m", variants)).toBe("m");
  });

  it("counts Bluesky graphemes, so a family emoji is one", () => {
    const family = "👨‍👩‍👧‍👦";
    const r = checkComposition({ ...base, networks: ["bluesky"], mainText: family.repeat(300) });
    expect(r.byNetwork.bluesky!.count).toBe(300);
    expect(r.ok).toBe(true);
  });

  it("finds the overflow on emoji text without splitting an emoji", () => {
    const text = "😀".repeat(141); // 2 each on X
    const at = overflowIndex("x", text, null)!;
    expect(at).toBe(140 * 2);
    expect(text.slice(0, at)).toBe("😀".repeat(140));
  });

  it("Instagram without media, YouTube without video and title", () => {
    const ig = checkComposition({ ...base, networks: ["instagram"], mainText: "hello" });
    expect(ig.problems.map((p) => p.message)).toEqual(["Instagram needs an image or video"]);
    const yt = checkComposition({ ...base, networks: ["youtube"], mainText: "x" });
    expect(yt.problems.map((p) => p.message)).toEqual(["YouTube needs a video", "YouTube needs a title"]);
    const ok = checkComposition({ ...base, networks: ["instagram"], mainText: "", media: [image] });
    expect(ok.ok).toBe(true);
  });

  it("empty text without media is refused where text is the post", () => {
    const r = checkComposition({ ...base, networks: ["threads"], mainText: "  " });
    expect(r.problems[0]!.message).toBe("Threads needs some text or an image");
  });

  it("only accepts web links", () => {
    expect(cleanLink("javascript:alert(1)")).toEqual({ ok: false });
    expect(cleanLink("not a link")).toEqual({ ok: false });
    expect(cleanLink("")).toEqual({ ok: true, url: null });
    expect(cleanLink("https://example.com/a")).toEqual({ ok: true, url: "https://example.com/a" });
  });
});
