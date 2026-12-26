import { describe, expect, it } from "vitest";
import { csvCell, csvFileName, toCsv } from "./csv";
import type { ActivityRow } from "./query";

const row = (over: Partial<ActivityRow>): ActivityRow => ({
  id: 1,
  at: new Date("2030-12-01T10:00:00Z"),
  memberId: null,
  actorEmail: "ada@example.com",
  actorName: "Ada",
  action: "post.made_visible",
  targetType: null,
  targetId: null,
  targetLabel: "First post",
  appSlug: "gridora",
  ip: "203.0.113.7",
  details: {},
  memberName: null,
  appName: null,
  ...over,
});

describe("CSV cells", () => {
  it("quotes what needs quoting and doubles quotes", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell(null)).toBe("");
  });

  it("prefixes a quote to anything a spreadsheet would run as a formula", () => {
    for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1"]) {
      expect(csvCell(bad).replace(/^"/, "").startsWith("'")).toBe(true);
    }
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csvCell("a=b")).toBe("a=b");
    expect(csvCell("2030-12-01T10:00:00.000Z")).toBe("2030-12-01T10:00:00.000Z");
  });
});

describe("CSV file", () => {
  it("names the Studio, a stranger and a member of an older entry", () => {
    const nobody = { actorName: null, actorEmail: null };
    const csv = toCsv([
      row({ ...nobody, action: "social.delivery_published" }),
      row({ action: "signin.failed", actorName: null, actorEmail: "stranger@example.com" }),
      row({ ...nobody, memberId: "0b5f6a52-6f0c-4b9a-9a55-0f7a3c1d2e3f", memberName: "Ada" }),
    ]);
    expect(
      csv
        .split("\r\n")
        .slice(1, 4)
        .map((line) => line.split(",").slice(1, 3)),
    ).toEqual([
      ["The Studio", ""],
      ["Someone not signed in", "stranger@example.com"],
      ["Ada", ""],
    ]);
  });

  it("has a header, one line per entry, CRLF ends", () => {
    const csv = toCsv([row({}), row({ id: 2, targetLabel: "=cmd|' /C calc'!A0", actorName: "Bo, Jr." })]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Time (UTC),Member,Email,Action,Action code,Target,App,IP address,Connected tool");
    expect(lines[1]).toBe(
      "2030-12-01T10:00:00.000Z,Ada,ada@example.com,made a post visible,post.made_visible,First post,gridora,203.0.113.7,",
    );
    expect(lines[2]).toContain('"Bo, Jr."');
    expect(lines[2]).toContain("'=cmd|' /C calc'!A0");
    expect(lines[3]).toBe("");
    expect(csv).not.toContain("\u2014");
  });
  it("names the connected tool an entry came through, as text a spreadsheet does not run", () => {
    const via = (name: string) => row({ details: { via: { kind: "mcp", name } } });
    const lines = toCsv([via("Claude"), via("=1+1")]).split("\r\n");
    expect(lines[1]).toMatch(/,"Claude, over MCP"$/);
    expect(lines[2]).toMatch(/,"'=1\+1, over MCP"$/);
  });
  it("names the file after the dates", () => {
    expect(csvFileName({})).toBe("activity.csv");
    expect(csvFileName({ from: "2030-12-01", to: "2030-12-31" })).toBe(
      "activity-2030-12-01-to-2030-12-31.csv",
    );
  });
});
