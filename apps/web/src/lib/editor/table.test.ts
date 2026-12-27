// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { blogExtensions } from "./extensions";
import { checkBody } from "./roundtrip";
import { insertTable, runTableAction, tableState } from "./table";

const rects = { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() };
Object.assign(Range.prototype, rects);
Object.assign(Text.prototype, rects);

let editor: Editor;
afterEach(() => editor?.destroy());

const open = (content: string) =>
  (editor = new Editor({ extensions: blogExtensions(), content, contentType: "markdown" }));
/** Puts the caret at the end of the first text that reads `text`. */
function caretAfter(text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(text)) at = pos + node.text.indexOf(text) + text.length;
  });
  editor.commands.setTextSelection(at);
}
const press = (key: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, ...more, bubbles: true, cancelable: true });
  editor.view.someProp("handleKeyDown", (f) => f(editor.view, event) || undefined);
};
const saved = () => editor.getMarkdown().trimEnd();
const body = "Intro.\n\n|A|B|\n|:--|--:|\n|1|2|\n\n| x |\n|---|\n| y |";

describe("tables in the visual editor", () => {
  it("leaves a table as written when the text around it changes", () => {
    open(body);
    caretAfter("Intro.");
    editor.commands.insertContent(" More.");
    expect(saved()).toBe(body.replace("Intro.", "Intro. More."));
  });
  it("rewrites only the table that changed, and keeps its alignment", () => {
    open(body);
    caretAfter("1");
    editor.commands.insertContent("0");
    expect(saved()).toBe("Intro.\n\n| A | B |\n| :-- | --: |\n| 10 | 2 |\n\n| x |\n|---|\n| y |");
  });
  it("puts a new table after the block with the caret, ready to type in", () => {
    open("- one\n- two\n\nEnd.");
    caretAfter("one");
    insertTable(editor);
    editor.commands.insertContent("Name");
    expect(saved()).toBe("- one\n- two\n\n| Name |  |\n| --- | --- |\n|  |  |\n|  |  |\n\nEnd.");
    expect(checkBody(saved())).toEqual({ ok: true });
  });
  it("takes the place of an empty line", () => {
    open("");
    insertTable(editor);
    expect(saved()).toBe("|  |  |\n| --- | --- |\n|  |  |\n|  |  |");
    expect(checkBody(saved())).toEqual({ ok: true });
  });
  it("adds and deletes rows and columns", () => {
    open("| a | b |\n| --- | --: |\n| 1 | 2 |");
    caretAfter("2");
    runTableAction(editor, "rowBelow");
    expect(saved()).toBe("| a | b |\n| --- | --: |\n| 1 | 2 |\n|  |  |");
    runTableAction(editor, "columnRight");
    runTableAction(editor, "columnLeft");
    expect(saved()).toContain("| a |  | b |  |\n| --- | --- | --: | --- |");
    runTableAction(editor, "deleteColumn");
    expect(saved()).toContain("| a |  |  |\n| --- | --- | --- |");
    caretAfter("1");
    runTableAction(editor, "deleteRow");
    expect(saved()).toBe("| a |  |  |\n| --- | --- | --- |\n|  |  |  |");
    runTableAction(editor, "deleteTable");
    expect(saved()).toBe("");
  });
  it("keeps the header row and the last column", () => {
    open("Text\n\n| a |\n|---|\n| 1 |");
    caretAfter("Text");
    expect(tableState(editor)).toBeNull();
    caretAfter("a");
    expect(tableState(editor)).toEqual({ canDeleteRow: false, canDeleteColumn: false });
    caretAfter("1");
    expect(tableState(editor)).toEqual({ canDeleteRow: true, canDeleteColumn: false });
  });
  it("moves down with Enter and leaves the table after the last row", () => {
    open("| a |\n|---|\n| 1 |");
    caretAfter("a");
    press("Enter", { shiftKey: true });
    press("Enter");
    editor.commands.insertContent("0");
    press("Enter");
    editor.commands.insertContent("After");
    expect(saved()).toBe("| a |\n| --- |\n| 01 |\n\nAfter");
  });
  it("turns a pasted table into one Markdown can hold", () => {
    open("");
    editor.commands.insertContent(
      "<table><tr><td colspan='2'>Wide</td></tr><tr><th>x</th><td><p>one<br>two</p><p>three</p></td></tr></table>",
    );
    expect(checkBody(saved())).toEqual({ ok: true });
    for (const word of ["Wide", "x", "one two", "three"]) expect(saved()).toContain(word);
  });
});
