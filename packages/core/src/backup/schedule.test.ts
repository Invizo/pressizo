import { describe, expect, it } from "vitest";
import { dailyInZone, nextRun, parseFrequency } from "./schedule";

const berlin = "Europe/Berlin";
const next = (frequency: string, after: string, zone = berlin) =>
  nextRun(frequency, new Date(after), zone).toISOString();

describe("backup frequency", () => {
  it.each([
    ["every_minute", "2027-01-10T09:01:00.000Z"],
    ["hourly", "2027-01-10T10:00:00.000Z"],
    ["daily", "2027-01-10T23:00:00.000Z"],
    ["weekly", "2027-01-16T23:00:00.000Z"],
    ["monthly", "2027-01-31T23:00:00.000Z"],
    ["yearly", "2027-12-31T23:00:00.000Z"],
  ])("%s runs at the start of that time in the workspace's clock", (name, at) => {
    expect(parseFrequency(name)).toBe(name);
    expect(next(name, "2027-01-10T09:00:30Z")).toBe(at);
  });

  it("takes a cron expression with five fields, with spaces around it", () => {
    expect(parseFrequency("  30  2 * *   1-5 ")).toBe("30 2 * * 1-5");
    expect(parseFrequency("0 6 * * thu")).toBe("0 6 * * thu");
    expect(next("30 2 * * *", "2027-01-10T09:00:00Z", "Asia/Dhaka")).toBe("2027-01-10T20:30:00.000Z");
  });

  it.each([
    "every day at noon",
    "",
    "Daily",
    "@daily",
    "* * * * * *",
    "0 0 * *",
    "61 * * * *",
    "H 2 * * *",
    "0 0 30 2 *",
  ])("refuses %j", (text) => expect(parseFrequency(text)).toBeNull());

  it("runs once on the night the clocks go forward and once on the night they go back", () => {
    expect(next("30 2 * * *", "2027-03-27T12:00:00Z")).toBe("2027-03-28T01:30:00.000Z");
    expect(next("30 2 * * *", "2027-03-28T01:30:00Z")).toBe("2027-03-29T00:30:00.000Z");
    expect(next("30 2 * * *", "2027-10-30T12:00:00Z")).toBe("2027-10-31T00:30:00.000Z");
    expect(next("30 2 * * *", "2027-10-31T00:30:00Z")).toBe("2027-11-01T01:30:00.000Z");
  });

  it("writes 02:30 UTC in the workspace's own clock", () => {
    const winter = new Date("2027-01-10T09:00:00Z");
    expect(dailyInZone(2, 30, berlin, winter)).toBe("30 3 * * *");
    expect(dailyInZone(2, 30, berlin, new Date("2027-07-10T09:00:00Z"))).toBe("30 4 * * *");
    expect(dailyInZone(2, 30, "Asia/Kolkata", winter)).toBe("0 8 * * *");
    expect(dailyInZone(2, 30, "America/Sao_Paulo", winter)).toBe("30 23 * * *");
  });
});
