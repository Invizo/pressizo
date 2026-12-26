import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activityLog } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { checkActivityRetention, isPrunable, RETENTION_DAYS, retentionCutoff } from "./retention";

const DAY = 86_400_000;

describe("retention", () => {
  it("is one year and the cutoff is exact", () => {
    const now = new Date("2031-06-15T12:00:00Z");
    expect(RETENTION_DAYS).toBe(365);
    expect(retentionCutoff(now).toISOString()).toBe("2030-06-15T12:00:00.000Z");
  });

  it("never marks an entry younger than a year as prunable", () => {
    const now = new Date("2031-06-15T12:00:00Z");
    for (const days of [0, 1, 30, 200, 364, 364.99]) {
      expect(isPrunable(new Date(now.getTime() - days * DAY), now), `${days} days`).toBe(false);
    }
    expect(isPrunable(new Date(now.getTime() - 365 * DAY), now)).toBe(false);
    expect(isPrunable(new Date(now.getTime() - 365 * DAY - 1), now)).toBe(true);
  });

  describe("in the database", () => {
    let fx: AuthFixture;
    beforeAll(async () => {
      fx = await createAuthFixture();
      const now = Date.now();
      await fx.db.insert(activityLog).values([
        { at: new Date(now - 364 * DAY), action: "retention.young", actorName: "Ada" },
        { at: new Date(now - 10 * DAY), action: "retention.recent", actorName: "Ada" },
        { at: new Date(now - 400 * DAY), action: "retention.old", actorName: "Ada" },
      ]);
    });
    afterAll(async () => fx.close());

    it("no statement removes or changes an entry younger than a year, or any other", async () => {
      for (const statement of [
        "delete from activity_log where action = 'retention.young'",
        "delete from activity_log where at > now() - interval '1 year'",
        "update activity_log set action = 'x' where action = 'retention.recent'",
        "truncate activity_log",
      ]) {
        await expect(fx.temp.sql.unsafe(statement), statement).rejects.toThrow(/append-only/);
      }
      const rows = await fx.temp
        .sql`select action from activity_log where action like 'retention.%' order by action`;
      expect(rows.map((r) => r.action)).toEqual(["retention.old", "retention.recent", "retention.young"]);
    });

    it("the check passes on a migrated database and reports the oldest entry", async () => {
      const report = await checkActivityRetention(fx.db);
      expect(report.ok).toBe(true);
      expect(report.missing).toEqual([]);
      expect(report.oldestEntryAt).toBeInstanceOf(Date);
    });

    it("the check fails loudly when the protection is removed", async () => {
      const other = await createAuthFixture();
      try {
        await other.temp.sql.unsafe("drop trigger activity_log_no_update_delete on activity_log");
        const report = await checkActivityRetention(other.db);
        expect(report).toMatchObject({ ok: false, missing: ["activity_log_no_update_delete"] });
      } finally {
        await other.close();
      }
    });
  });
});
