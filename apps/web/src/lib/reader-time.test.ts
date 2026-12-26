import { describe, expect, it } from "vitest";
import { readerTime } from "./reader-time";

const BERLIN = "Europe/Berlin";
const DHAKA = "Asia/Dhaka";

describe("the send time where the reader is", () => {
  it("is five hours later in Dhaka in winter and four in summer", () => {
    expect(readerTime("2027-01-12T14:00", BERLIN, DHAKA)).toBe("That is 19:00 where you are (Asia/Dhaka).");
    expect(readerTime("2027-07-12T14:00", BERLIN, DHAKA)).toBe("That is 18:00 where you are (Asia/Dhaka).");
  });

  it("names the day when it is another one", () => {
    expect(readerTime("2027-01-12T22:00", BERLIN, DHAKA)).toBe(
      "That is 03:00 on Wednesday 13 January where you are (Asia/Dhaka).",
    );
    expect(readerTime("2027-01-12T03:00", BERLIN, "America/New_York")).toBe(
      "That is 21:00 on Monday 11 January where you are (America/New York).",
    );
  });

  it("says nothing when the clocks show the same, also in another zone", () => {
    expect(readerTime("2027-01-12T14:00", BERLIN, BERLIN)).toBeNull();
    expect(readerTime("2027-01-12T14:00", BERLIN, "Europe/Paris")).toBeNull();
    // Tunis has no summer time: the same as Berlin in winter only.
    expect(readerTime("2027-01-12T14:00", BERLIN, "Africa/Tunis")).toBeNull();
    expect(readerTime("2027-07-12T14:00", BERLIN, "Africa/Tunis")).toContain("13:00");
  });

  it("follows the day the clocks change, 28 March 2027", () => {
    expect(readerTime("2027-03-28T01:30", BERLIN, DHAKA)).toContain("06:30");
    expect(readerTime("2027-03-28T03:30", BERLIN, DHAKA)).toContain("07:30");
    // 02:30 does not exist on that day.
    expect(readerTime("2027-03-28T02:30", BERLIN, DHAKA)).toBeNull();
  });

  it("says nothing without a time or without a zone", () => {
    expect(readerTime("", BERLIN, DHAKA)).toBeNull();
    expect(readerTime("2027-01-12T", BERLIN, DHAKA)).toBeNull();
    expect(readerTime("2027-01-12T14:00", BERLIN, null)).toBeNull();
  });
});
