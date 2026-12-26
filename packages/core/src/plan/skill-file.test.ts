import { describe, expect, it } from "vitest";
import { parseSkillFile } from "./skill-file";

describe("parseSkillFile", () => {
  it("takes the name from the front matter and the rest as instructions", () => {
    expect(
      parseSkillFile(
        "SKILL.md",
        "---\nname: friendly-how-to\ndescription: How we write guides\n---\n\n# Guide\n\nShort sentences.\n",
      ),
    ).toEqual({ name: "friendly-how-to", instructions: "# Guide\n\nShort sentences." });
  });

  it("uses the file name when there is no front matter", () => {
    expect(parseSkillFile("shop-owner_voice.txt", "Write for shop owners.")).toEqual({
      name: "shop owner voice",
      instructions: "Write for shop owners.",
    });
  });

  it("reads a file saved on Windows and a quoted name", () => {
    expect(parseSkillFile("a.md", '---\r\nname: "Launch posts"\r\n---\r\nStart with the date.')).toEqual({
      name: "Launch posts",
      instructions: "Start with the date.",
    });
  });
});
