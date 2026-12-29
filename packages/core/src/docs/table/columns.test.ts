import { describe, expect, it } from "vitest";
import {
  addressFrom,
  canTurn,
  choicesFrom,
  COLUMN_KINDS,
  dayFrom,
  heldValue,
  numberFrom,
  readValue,
  turnValue,
  valueWords,
  type CellValue,
  type Column,
  type ColumnKind,
} from "./columns";

const ANN = "11111111-1111-4111-8111-111111111111";
const people = new Map([[ANN, "Ann Example"]]);
const choices = [
  { id: "planned1", name: "Planned", tone: "neutral" as const },
  { id: "done0001", name: "Done", tone: "ok" as const },
  { id: "twelve01", name: "12", tone: "neutral" as const },
];
const column = (kind: ColumnKind): Column => ({
  id: "column01",
  kind,
  name: "Column",
  ...(kind === "choice" || kind === "choices" ? { choices } : {}),
});

describe("reading a number", () => {
  it.each([
    ["12", 12],
    ["-3.5", -3.5],
    ["1,200", 1200],
    ["1,200,000", 1_200_000],
    ["1200,50", 1200.5],
    ["1.200,50 €", 1200.5],
    ["$1,200.50", 1200.5],
    ["1.200", 1.2],
    ["1.200.000", 1_200_000],
    ["12 %", 12],
    ["1 200", 1200],
    ["-0", 0],
  ])("%s", (words, value) => expect(numberFrom(words)).toBe(value));
  it.each(["twelve", "12 people", "1,2,3", "1.2.3", "", ".", "1e5", "Infinity", "9999999999999999999"])(
    "not %s",
    (words) => expect(numberFrom(words)).toBeNull(),
  );
  it("answers at once, however long the words are", () => {
    const start = performance.now();
    expect(numberFrom(`${"1".repeat(59_000)}x`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe("reading a date", () => {
  it.each([
    ["2026-12-24", "2026-12-24"],
    ["24.12.2026", "2026-12-24"],
    ["24 Dec 2026", "2026-12-24"],
    ["December 24, 2026", "2026-12-24"],
    ["1. 2. 2027", "2027-02-01"],
  ])("%s", (words, day) => expect(dayFrom(words)).toBe(day));
  it.each(["2026-02-30", "12/24/2026", "tomorrow", "24", "24 Foo 2026"])("not %s", (words) =>
    expect(dayFrom(words)).toBeNull(),
  );
});

describe("reading an address", () => {
  it("takes websites, with or without https", () => {
    expect(addressFrom("example.com/pricing")).toBe("https://example.com/pricing");
    expect(addressFrom("http://example.com")).toBe("http://example.com");
  });
  it.each(["javascript:alert(1)", "/docs", "example", "https://", "ftp://example.com", "https://a b.com"])(
    "not %s",
    (words) => expect(addressFrom(words)).toBeNull(),
  );
});

describe("a value", () => {
  it("says what the column needs instead", () => {
    expect(readValue(column("number"), "many")).toEqual({
      ok: false,
      message: "This needs a number, such as 12 or 12.5.",
    });
    expect(readValue(column("choice"), "Later")).toMatchObject({ ok: false });
    expect(readValue(column("person"), "Ann")).toMatchObject({ ok: false });
  });
  it("is empty again when nothing is given", () => {
    for (const kind of COLUMN_KINDS) expect(readValue(column(kind), "")).toEqual({ ok: true, value: null });
  });
  it("finds a choice by its number or its name", () => {
    expect(readValue(column("choice"), "done0001")).toEqual({ ok: true, value: "done0001" });
    expect(readValue(column("choice"), "done")).toEqual({ ok: true, value: "done0001" });
    expect(readValue(column("choices"), "done, Planned, done")).toEqual({
      ok: true,
      value: ["done0001", "planned1"],
    });
    expect(readValue(column("choices"), ["done0001", "gone"])).toMatchObject({ ok: false });
  });
  it("leaves out a choice that was taken away", () => {
    expect(heldValue(column("choices"), ["gone", "done0001"])).toEqual(["done0001"]);
    expect(heldValue(column("choice"), "gone")).toBeNull();
  });
  it("is said in words", () => {
    expect(valueWords(column("choices"), ["done0001", "planned1"])).toBe("Done, Planned");
    expect(valueWords(column("person"), ANN, people)).toBe("Ann Example");
    expect(valueWords(column("number"), null)).toBe("");
  });
});

/** A usual value of each kind, and what becomes of it in every other kind. "-" does not fit. */
const VALUES: Record<ColumnKind, CellValue> = {
  text: "Done",
  number: 12,
  choice: "done0001",
  choices: ["done0001"],
  person: ANN,
  date: "2026-12-24",
  tick: true,
  link: "https://example.com",
  post: `blog:${ANN}`,
  rows: [ANN],
};
const FITS: Record<ColumnKind, Partial<Record<ColumnKind, CellValue>>> = {
  text: { choice: "done0001", choices: ["done0001"], tick: true },
  number: { text: "12", choice: "twelve01", choices: ["twelve01"] },
  choice: { text: "Done", choices: ["done0001"], tick: true },
  choices: { text: "Done", choice: "done0001", tick: true },
  person: { text: "Ann Example" },
  date: { text: "2026-12-24" },
  tick: { text: "Yes", number: 1 },
  link: { text: "https://example.com" },
  post: {},
  rows: {},
};

describe("turning a column into another kind", () => {
  for (const from of COLUMN_KINDS)
    for (const to of COLUMN_KINDS) {
      if (from === to) continue;
      it(`${from} into ${to}`, () =>
        expect(turnValue(column(from), column(to), VALUES[from], people)).toEqual(FITS[from][to] ?? null));
    }
  it("reads words as what they mean", () => {
    const text = column("text");
    expect(turnValue(text, column("number"), "1,200")).toBe(1200);
    expect(turnValue(text, column("date"), "24.12.2026")).toBe("2026-12-24");
    expect(turnValue(text, column("link"), "example.com")).toBe("https://example.com");
    expect(turnValue(column("choices"), column("choice"), ["done0001", "planned1"])).toBeNull();
  });
  it("is not offered where every value would be lost", () => {
    expect(canTurn("text", "rows")).toBe(false);
    expect(canTurn("rows", "text")).toBe(false);
    expect(canTurn("text", "person")).toBe(false);
  });
  it("makes choices from the words that are there", () => {
    expect(choicesFrom(["Berlin", "berlin ", "Rome", "", "Rome", "Rome"])!.map((c) => c.name)).toEqual([
      "Rome",
      "Berlin",
    ]);
    expect(choicesFrom(Array.from({ length: 101 }, (_, i) => `Word ${i}`))).toBeNull();
  });
});
