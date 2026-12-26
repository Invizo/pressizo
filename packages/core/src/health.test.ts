import { describe, expect, it } from "vitest";
import { runReadiness } from "./health";

describe("runReadiness", () => {
  it("is ready when every check passes", async () => {
    const report = await runReadiness({ database: async () => {}, mail: async () => {} });
    expect(report).toEqual({ ready: true, checks: { database: "ok", mail: "ok" } });
  });

  it("names the failed check and hides the error text", async () => {
    const report = await runReadiness({
      database: async () => {
        throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2");
      },
      storage: async () => {},
    });
    expect(report.ready).toBe(false);
    expect(report.checks).toEqual({ database: "failed", storage: "ok" });
    expect(JSON.stringify(report)).not.toContain("hunter2");
  });

  it("fails a check that does not answer in time", async () => {
    const report = await runReadiness({ mail: () => new Promise(() => {}) }, 20);
    expect(report.checks.mail).toBe("failed");
  });
});
