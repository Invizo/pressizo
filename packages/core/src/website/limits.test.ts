import { describe, expect, it } from "vitest";
import { Budget, networkOf, WindowCounter } from "./limits";

const MINUTE = 60_000;

describe("counting in memory", () => {
  it("counts within a window and starts again with the next", () => {
    const counter = new WindowCounter(MINUTE, 10, true);
    const start = 10 * MINUTE + 59_000;
    expect([counter.add("a", start), counter.add("a", start), counter.add("b", start)]).toEqual([1, 2, 1]);
    expect(counter.secondsLeft("a", start)).toBe(1);
    expect(counter.add("a", 11 * MINUTE)).toBe(1);
  });

  it("starts with the first hit when it is not tied to the clock", () => {
    const counter = new WindowCounter(15 * MINUTE, 10);
    counter.add("a", 14 * MINUTE);
    expect(counter.hits("a", 28 * MINUTE)).toBe(1);
    expect(counter.secondsLeft("a", 28 * MINUTE)).toBe(60);
    expect(counter.hits("a", 29 * MINUTE)).toBe(0);
  });

  it("keeps a fixed number of names and forgets the oldest", () => {
    const counter = new WindowCounter(MINUTE, 10_000);
    for (let i = 0; i < 10_001; i++) counter.add(`n${i}`, 0);
    expect(counter.size).toBe(10_000);
    expect([counter.hits("n0", 0), counter.hits("n1", 0), counter.hits("n10000", 0)]).toEqual([0, 1, 1]);
  });
});

describe("places", () => {
  it("refuses the one too many and takes it again once a place is free", () => {
    const places = new Budget(20);
    const held = Array.from({ length: 20 }, () => places.take());
    expect(held.every(Boolean)).toBe(true);
    expect(places.take()).toBeNull();
    held[0]!();
    held[0]!();
    expect(places.inUse).toBe(19);
    expect(places.take()).not.toBeNull();
    expect(places.take()).toBeNull();
  });

  it("gives one visitor only a part", () => {
    const bytes = new Budget(100, 40);
    const first = bytes.take(40, "a");
    expect(bytes.take(1, "a")).toBeNull();
    expect(bytes.take(40, "b")).not.toBeNull();
    first!();
    expect(bytes.take(40, "a")).not.toBeNull();
  });
});

describe("whom an address counts for", () => {
  it.each([
    ["203.0.113.9", "203.0.113.9"],
    ["2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"],
    ["2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:203.0.113.9", "203.0.113.9"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
  ])("%s counts as %s", (address, network) => expect(networkOf(address)).toBe(network));
});
