import { describe, expect, it } from "vitest";
import { mentioned } from "./people";

const people = [
  { id: "1", name: "Ben" },
  { id: "2", name: "Ben Carter" },
  { id: "3", name: "Zoë Álvarez" },
  { id: "4", name: "owner@example.com" },
  { id: "5", name: "Ben Carter" },
];

describe("mentions in a comment", () => {
  it("mean the longest name that fits, whatever its letters", () => {
    expect(mentioned("Hi @Ben, look", people)).toEqual(["1"]);
    expect(mentioned("@ben carter and @ZOË ÁLVAREZ!", people)).toEqual(["2", "5", "3"]);
    expect(mentioned("Ask @owner@example.com.", people)).toEqual(["4"]);
  });

  it("are whole names and nothing else", () => {
    for (const text of ["Ben", "@Benjamin", "ben@example.com", "@", "@ Ben", ""])
      expect(mentioned(text, people)).toEqual([]);
  });
});
