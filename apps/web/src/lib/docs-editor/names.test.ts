import type { DocNames } from "@studio/core/docs/names";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayName, mentionName, NamesStore } from "./names";

const none: DocNames = { docs: {}, blog: {}, social: {}, people: {}, files: {} } as unknown as DocNames;
const day = { zone: "Europe/Berlin", now: new Date("2026-12-29T23:30:00Z") };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("days in a doc", () => {
  it("are named from the day in the time zone of the Studio", () => {
    expect(dayName("2026-12-30", day)).toBe("Today");
    expect(dayName("2026-12-31", day)).toBe("Tomorrow");
    expect(dayName("2026-12-29", day)).toBe("Yesterday");
    expect(dayName("2026-12-24", day)).toBe("Thu 24 Dec");
    expect(dayName("2027-01-04", day)).toBe("Mon 4 Jan 2027");
  });
});

describe("names behind the numbers in a doc", () => {
  it("shows the title of now, and tells who listens when it changes", async () => {
    const load = vi.fn(
      async () => ({ ...none, docs: { a: { state: "ok", title: "New" } } }) as unknown as DocNames,
    );
    const names = new NamesStore(
      { ...none, docs: { a: { state: "ok", title: "Old" } } } as unknown as DocNames,
      load,
    );
    const told = vi.fn();
    names.subscribe(told);
    expect(mentionName("doc", "a", names, day)).toEqual({ words: "Old", href: "/docs/a", quiet: false });
    await names.refresh();
    expect(mentionName("doc", "a", names, day).words).toBe("New");
    expect(told).toHaveBeenCalledTimes(1);
    await names.refresh();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("asks once for a number it does not know, and again after a save", async () => {
    const load = vi.fn(async () => none);
    const names = new NamesStore(none, load);
    expect(mentionName("person", "p", names, day).words).toBe("…");
    mentionName("person", "p", names, day);
    await vi.advanceTimersByTimeAsync(500);
    mentionName("person", "p", names, day);
    await vi.advanceTimersByTimeAsync(500);
    expect(load).toHaveBeenCalledTimes(1);
    names.saved();
    await vi.advanceTimersByTimeAsync(500);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("says nothing about what the member may not open", () => {
    const names = new NamesStore(
      {
        ...none,
        blog: { b: { state: "not_allowed" } },
        docs: { d: { state: "gone" } },
      } as unknown as DocNames,
      async () => null,
    );
    expect(mentionName("blog", "b", names, day)).toMatchObject({
      words: "A post you can't open",
      href: null,
    });
    expect(mentionName("doc", "d", names, day)).toMatchObject({
      words: "A doc that is not here any more",
      href: null,
    });
  });
});
