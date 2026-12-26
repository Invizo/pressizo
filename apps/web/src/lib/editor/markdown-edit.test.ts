import { describe, expect, it } from "vitest";
import {
  applyMarkdown,
  continueMarkdownList,
  pasteAddress,
  shortcutAction,
  type MarkdownAction,
} from "./markdown-edit";

/** Reads "«" and "»" as the selection and "|" as the caret, so a case shows what the person sees. */
function parse(shown: string) {
  const caret = shown.indexOf("|");
  if (caret >= 0) return { text: shown.replace("|", ""), start: caret, end: caret };
  const start = shown.indexOf("«");
  const end = shown.indexOf("»") - 1;
  return { text: shown.replace(/[«»]/g, ""), start, end };
}
const show = (r: { text: string; start: number; end: number }) =>
  r.start === r.end
    ? `${r.text.slice(0, r.start)}|${r.text.slice(r.start)}`
    : `${r.text.slice(0, r.start)}«${r.text.slice(r.start, r.end)}»${r.text.slice(r.end)}`;
const run = (shown: string, action: MarkdownAction) => {
  const { text, start, end } = parse(shown);
  return show(applyMarkdown(text, start, end, action));
};

describe("bold, italic and code", () => {
  it("marks the selection, and takes the marks off again", () => {
    expect(run("a «big» day", "bold")).toBe("a **«big»** day");
    expect(run("a **«big»** day", "bold")).toBe("a «big» day");
    expect(run("a «**big**» day", "bold")).toBe("a «big» day");
    expect(run("«big»", "italic")).toBe("_«big»_");
    expect(run("run «it»", "code")).toBe("run `«it»`");
  });
  it("marks the word the caret is in and leaves the caret there", () => {
    expect(run("a bi|g day", "bold")).toBe("a **bi|g** day");
    expect(run("a **bi|g** day", "bold")).toBe("a bi|g day");
    expect(run("দোকা|ন", "italic")).toBe("_দোকা|ন_");
  });
  it("puts the caret between the marks when there is no word", () => {
    expect(run("a | b", "bold")).toBe("a **|** b");
    expect(run("a **|** b", "bold")).toBe("a | b");
  });
  it("keeps spaces at the ends of the selection outside the marks", () => {
    expect(run("a« big »day", "bold")).toBe("a **«big»** day");
  });
  it("fences code of several lines on lines of its own, and takes the fence off again", () => {
    expect(run("«a\nb»", "code")).toBe("```\n«a\nb»\n```");
    expect(run("```\n«a\nb»\n```", "code")).toBe("«a\nb»");
    expect(run("x «a\nb» y", "code")).toBe("x \n```\n«a\nb»\n```\n y");
  });
});

describe("headings, lists and quotes", () => {
  it("marks every line the selection touches, and takes the marks off again", () => {
    expect(run("«one\ntwo»\nthree", "ul")).toBe("«- one\n- two»\nthree");
    expect(run("«- one\n- two»", "ul")).toBe("«one\ntwo»");
    expect(run("«one\ntwo»", "ol")).toBe("«1. one\n2. two»");
    expect(run("«one\ntwo»", "task")).toBe("«- [ ] one\n- [ ] two»");
    expect(run("«- [x] one\n- [ ] two»", "task")).toBe("«one\ntwo»");
  });
  it("changes one kind of list or heading into another", () => {
    expect(run("«- one\n- two»", "ol")).toBe("«1. one\n2. two»");
    expect(run("«1. one\n2. two»", "task")).toBe("«- [ ] one\n- [ ] two»");
    expect(run("«- [ ] one»", "ul")).toBe("«- one»");
    expect(run("### Voice|", "h2")).toBe("## Voice|");
    expect(run("## Voice|", "h2")).toBe("Voice|");
  });
  it("keeps the caret and the indent", () => {
    expect(run("on|e", "ul")).toBe("- on|e");
    expect(run("  - on|e", "ol")).toBe("  1. on|e");
    expect(run("|", "h3")).toBe("### |");
  });
  it("skips empty lines between items, but keeps a quote in one piece", () => {
    expect(run("«one\n\ntwo»", "ol")).toBe("«1. one\n\n2. two»");
    expect(run("«one\n\ntwo»", "quote")).toBe("«> one\n>\n> two»");
    expect(run("«> one\n>\n> two»", "quote")).toBe("«one\n\ntwo»");
  });
  it("leaves out the line a selection only reaches the start of", () => {
    expect(run("«one\n»two", "ul")).toBe("«- one»\ntwo");
  });
});

describe("links", () => {
  it("selects the address to type over", () => {
    expect(run("see «docs»", "link")).toBe("see [docs](«https://»)");
  });
  it("asks for the words when the selection is an address or nothing", () => {
    expect(run("«https://example.com»", "link")).toBe("[|](https://example.com)");
    expect(run("|", "link")).toBe("[|](https://)");
  });
  it("an address pasted over words makes them a link", () => {
    const paste = (shown: string, pasted: string) => {
      const { text, start, end } = parse(shown);
      const r = pasteAddress(text, start, end, pasted);
      return r && show(r);
    };
    expect(paste("see «docs» now", "https://example.com/a ")).toBe("see [docs](https://example.com/a)| now");
    expect(paste("«docs»", "https://example.com/a_(b)")).toBe("[docs](<https://example.com/a_(b)>)|");
    // Everything else is an ordinary paste.
    expect(paste("see |docs", "https://example.com")).toBeNull();
    expect(paste("«docs»", "two words")).toBeNull();
    expect(paste("«docs»", "javascript:alert(1)")).toBeNull();
    expect(paste("«a\nb»", "https://example.com")).toBeNull();
    expect(paste("«https://old.example.com»", "https://example.com")).toBeNull();
    expect(paste("[docs](«https://»)", "https://example.com")).toBeNull();
  });
});

describe("Enter in a list", () => {
  const enter = (shown: string) => {
    const { text, start } = parse(shown);
    const r = continueMarkdownList(text, start);
    return r && show(r);
  };
  it("starts the next item of the same kind", () => {
    expect(enter("- one|")).toBe("- one\n- |");
    expect(enter("  * one|")).toBe("  * one\n  * |");
    expect(enter("9. one|")).toBe("9. one\n10. |");
    expect(enter("- [x] one|")).toBe("- [x] one\n- [ ] |");
    expect(enter("- one| two")).toBe("- one\n- |two");
  });
  it("ends the list on an empty item", () => {
    expect(enter("- one\n- |")).toBe("- one\n|");
    expect(enter("- [ ] |")).toBe("|");
  });
  it("is an ordinary new line everywhere else", () => {
    expect(enter("one|")).toBeNull();
    expect(enter("**one**|")).toBeNull();
    expect(enter("|- one")).toBeNull();
  });
});

describe("keyboard shortcuts", () => {
  const key = (k: Partial<KeyboardEvent>) =>
    ({ key: "", code: "", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...k }) as never;
  it("are the ones GitHub uses", () => {
    expect(shortcutAction(key({ key: "b", ctrlKey: true }), false)).toBe("bold");
    expect(shortcutAction(key({ key: "i", metaKey: true }), true)).toBe("italic");
    expect(shortcutAction(key({ key: "e", metaKey: true }), true)).toBe("code");
    expect(shortcutAction(key({ key: "k", metaKey: true }), true)).toBe("link");
    expect(shortcutAction(key({ key: "P", metaKey: true, shiftKey: true }), true)).toBe("preview");
    expect(shortcutAction(key({ key: "L", metaKey: true, shiftKey: true }), true)).toBe("task");
  });
  it("find the number keys on every keyboard layout", () => {
    // Shift and 7 is "/" on a German keyboard and "&" on an American one.
    for (const typed of ["/", "&"])
      expect(shortcutAction(key({ key: typed, code: "Digit7", ctrlKey: true, shiftKey: true }), false)).toBe(
        "ol",
      );
  });
  it("leave Control alone on a Mac, where it moves the caret, and any other key", () => {
    expect(shortcutAction(key({ key: "e", ctrlKey: true }), true)).toBeNull();
    expect(shortcutAction(key({ key: "b" }), false)).toBeNull();
    expect(shortcutAction(key({ key: "b", ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(shortcutAction(key({ key: "a", ctrlKey: true }), false)).toBeNull();
  });
});
