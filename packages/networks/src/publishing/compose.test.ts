import { describe, expect, it } from "vitest";
import {
  checkComposition,
  cleanLink,
  cutToFit,
  MAX_THREAD,
  overflowIndex,
  splitThread,
  textFor,
} from "./compose";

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

describe("cutting a text to a network's limit", () => {
  const sentence = `${"word ".repeat(19)}end.`; // 99 characters

  it("ends at the last full sentence that fits", () => {
    const text = [sentence, sentence, sentence].join(" ");
    const cut = cutToFit("x", text, null)!;
    expect(cut.at).toBe("sentence");
    expect(cut.text).toBe(`${sentence} ${sentence}`);
    expect(checkComposition({ ...base, networks: ["x"], mainText: cut.text }).ok).toBe(true);
  });

  it("keeps a sentence that ends exactly at the limit, and room for the link", () => {
    const exact = `${"a".repeat(279)}.`;
    expect(cutToFit("x", `${exact} More.`, null)).toEqual({ text: exact, at: "sentence" });
    const link = "https://example.com/guide";
    const withLink = cutToFit("x", [sentence, sentence, sentence].join(" "), link)!;
    expect(checkComposition({ ...base, networks: ["x"], mainText: withLink.text, link }).ok).toBe(true);
  });

  it("without a sentence ends at a word, and never in the middle of an emoji", () => {
    expect(cutToFit("x", `${"a".repeat(270)} ${"b".repeat(50)}`, null)).toEqual({
      text: "a".repeat(270),
      at: "word",
    });
    expect(cutToFit("x", "😀".repeat(200), null)).toEqual({ text: "😀".repeat(140), at: "character" });
  });

  it("a dot inside a number or an address ends no sentence", () => {
    const text = `Version 2.4 is on example.com ${"now ".repeat(80)}`;
    expect(cutToFit("x", text, null)!.at).toBe("word");
  });

  it("gives nothing when the text fits", () => {
    expect(cutToFit("x", "Short.", null)).toBeNull();
  });
});

describe("a text as a thread", () => {
  const sentences = Array.from({ length: 9 }, (_, i) => `${"word ".repeat(17)}number ${i + 1}.`);

  it("makes parts that each fit, end at full sentences and lose nothing", () => {
    const text = sentences.join(" ");
    const [first, ...thread] = splitThread("x", text, null);
    const r = checkComposition({
      ...base,
      networks: ["x"],
      mainText: "",
      variants: { x: { text: first!, thread } },
    });
    expect(r.problems).toEqual([]);
    expect(thread.length).toBeGreaterThan(1);
    expect([first, ...thread].every((p) => p!.endsWith("."))).toBe(true);
    expect([first, ...thread].join(" ")).toBe(text);
  });

  it("prefers the end of a paragraph, and leaves room for the link in the first part", () => {
    const text = `${sentences[0]}\n\n${sentences[1]} ${sentences[2]} ${sentences[3]}`;
    expect(splitThread("x", text, null)[0]).toBe(sentences[0]);
    const link = "https://example.com/guide";
    const [first] = splitThread("x", "a ".repeat(400), link);
    expect(checkComposition({ ...base, networks: ["x"], mainText: first!, link }).ok).toBe(true);
  });

  it("stops at the most parts a thread may have, and the check says so", () => {
    const parts = splitThread("x", "a ".repeat(6000), null);
    expect(parts).toHaveLength(MAX_THREAD + 1);
    const r = checkComposition({
      ...base,
      networks: ["x"],
      mainText: parts[0]!,
      variants: { x: { thread: parts.slice(1) } },
    });
    expect(r.byNetwork.x!.issues).toMatchObject([{ kind: "thread", part: MAX_THREAD + 1 }]);
  });

  it("says which part is too long, and that a network without replies cannot send one", () => {
    const variants = { x: { thread: ["Fine", "a".repeat(290)] } };
    const input = { ...base, networks: ["x"] as const, mainText: "One", variants };
    expect(checkComposition(input).problems).toEqual([
      { network: "x", message: "X allows 280 characters. Part 3 of the thread is 290." },
    ]);
    const without = checkComposition({
      ...input,
      variants: { x: { thread: ["Fine"] } },
      commentNetworks: ["linkedin"],
    });
    expect(without.problems[0]!.message).toContain("cannot send a thread");
  });

  it("is ignored on a network that has none", () => {
    const r = checkComposition({
      ...base,
      networks: ["linkedin"],
      mainText: "One",
      variants: { linkedin: { thread: ["Two"] } },
    });
    expect(r.byNetwork.linkedin!.thread).toEqual([]);
  });
});

describe("a file left out on one network", () => {
  const png = { ...image, id: "f2", name: "plan.png", mimeType: "image/png" };
  const media = [{ ...image, id: "f1" }, png];

  it("is checked only where it is sent", () => {
    const before = checkComposition({ ...base, networks: ["instagram", "x"], mainText: "Text", media });
    expect(before.byNetwork.instagram!.issues).toMatchObject([
      { kind: "media", code: "wrong_type", fileId: "f2" },
    ]);
    const after = checkComposition({
      ...base,
      networks: ["instagram", "x"],
      mainText: "Text",
      media,
      variants: { instagram: { leaveOut: ["f2"] } },
    });
    expect(after.ok).toBe(true);
  });

  it("leaving out the last file brings back that Instagram needs one", () => {
    const r = checkComposition({
      ...base,
      networks: ["instagram"],
      mainText: "Text",
      media: [png],
      variants: { instagram: { leaveOut: ["f2"] } },
    });
    expect(r.problems).toEqual([{ network: "instagram", message: "Instagram needs an image or video" }]);
  });
});
