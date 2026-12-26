import { describe, expect, it } from "vitest";
import { acceptRequestId, currentRequestId, enterRequest, withRequestId } from "./context";

describe("request ID", () => {
  it("keeps a well-formed ID and replaces anything else", () => {
    expect(acceptRequestId("req-12345678")).toBe("req-12345678");
    for (const bad of [null, undefined, "", "short", "has spaces in it", "x".repeat(100), "a\nb-12345678"]) {
      const id = acceptRequestId(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("follows async work and does not leak to other runs", async () => {
    expect(currentRequestId()).toBeNull();
    const seen = await Promise.all(
      ["req-aaaaaaaa", "req-bbbbbbbb"].map((id) =>
        withRequestId(id, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return currentRequestId();
        }),
      ),
    );
    expect(seen).toEqual(["req-aaaaaaaa", "req-bbbbbbbb"]);
    expect(currentRequestId()).toBeNull();
  });

  it("enterRequest sets the ID for the rest of the current async run", async () => {
    await withRequestId("req-outer-0001", async () => {
      enterRequest("req-inner-0001");
      await Promise.resolve();
      expect(currentRequestId()).toBe("req-inner-0001");
    });
  });
});
