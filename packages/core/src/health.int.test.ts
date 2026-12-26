import { describe, expect, it } from "vitest";
import { databaseCheck, runReadiness } from "./health";
import { testDatabaseUrl } from "./testing/env";

describe("database readiness against Postgres", () => {
  it("passes against the running database", async () => {
    const report = await runReadiness({ database: databaseCheck(testDatabaseUrl()) });
    expect(report.checks.database).toBe("ok");
  });

  it("fails and names the database when Postgres is unreachable", async () => {
    const url = new URL(testDatabaseUrl());
    url.port = "1";
    const report = await runReadiness({ database: databaseCheck(url.toString()) });
    expect(report).toEqual({ ready: false, checks: { database: "failed" } });
  });
});
