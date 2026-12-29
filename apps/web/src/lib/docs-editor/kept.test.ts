// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepSteps, letGo, newClient, startPage } from "./kept";
import type { Kept } from "./sync";

const kept = (client: string): Kept =>
  ({ client, since: 4, steps: [{ stepType: "replace" }] }) as unknown as Kept;

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Locks as a browser has them: one page holds a name until it lets go. */
function locks() {
  const held = new Set<string>();
  const request = async (
    name: string,
    _options: unknown,
    run: (lock: { name: string } | null) => Promise<void> | undefined,
  ) => {
    if (held.has(name)) return run(null);
    held.add(name);
    await run({ name });
    held.delete(name);
  };
  vi.stubGlobal("navigator", { locks: { request } });
}

describe("text that could not be saved yet", () => {
  it("is taken over by the next page of the same member and doc", async () => {
    locks();
    const first = await startPage("ada", "doc");
    expect(first.kept).toBeNull();
    keepSteps("ada", "doc", first.client, kept(first.client));
    letGo(first.client);
    await Promise.resolve();
    const next = await startPage("ada", "doc");
    expect(next.client).toBe(first.client);
    expect(next.kept?.steps).toHaveLength(1);
    letGo(next.client);
  });

  it("stays with the tab that is still open", async () => {
    locks();
    const first = await startPage("ada", "doc");
    keepSteps("ada", "doc", first.client, kept(first.client));
    const second = await startPage("ada", "doc");
    expect(second.client).not.toBe(first.client);
    expect(second.kept).toBeNull();
    letGo(first.client);
    letGo(second.client);
  });

  it("is not for another member or another doc", async () => {
    locks();
    const client = newClient();
    keepSteps("ada", "doc", client, kept(client));
    expect((await startPage("grace", "doc")).kept).toBeNull();
    expect((await startPage("ada", "other")).kept).toBeNull();
  });

  it("goes away when it is saved, and after 30 days", async () => {
    locks();
    const client = newClient();
    keepSteps("ada", "doc", client, kept(client));
    keepSteps("ada", "doc", client, null);
    expect(localStorage).toHaveLength(0);
    vi.useFakeTimers({ now: new Date("2027-01-01T00:00:00Z"), toFake: ["Date"] });
    keepSteps("ada", "doc", client, kept(client));
    vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
    expect((await startPage("ada", "doc")).kept).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it("says when this browser cannot keep it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(keepSteps("ada", "doc", "c", kept("c"))).toBe(false);
  });
});
