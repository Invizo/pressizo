import { describe, expect, it } from "vitest";
import { backupName, isSafeKey, momentOf, parseBackupName, planRetention, type Limits } from "./plan";

const day = (d: string) => new Date(`${d}T02:30:00.000Z`);

describe("backup names", () => {
  it("round-trip through a sortable UTC stamp", () => {
    const name = backupName("dump", day("2027-01-05"));
    expect(name).toBe("studio-20270105-023000.dump");
    expect(parseBackupName(name)).toEqual({ kind: "dump", at: day("2027-01-05") });
    expect(parseBackupName("studio-20270105-023000.manifest.json")).toMatchObject({ kind: "manifest" });
    expect(parseBackupName("notes.txt")).toBeNull();
    expect(parseBackupName("studio-20270105-023000.dump.partial")).toBeNull();
  });
});

describe("retention", () => {
  const MB = 1e6;
  const picture = { key: "media/picture.png", size: 400 * MB };
  const made = (d: string, files = [picture]) => ({
    name: `studio-${d.replaceAll("-", "")}-023000`,
    dumpBytes: 100 * MB,
    files,
  });
  const all = ["2026-11-01", "2026-12-01", "2026-12-20", "2026-12-21"].map((d) => made(d));
  const removed = (limits: Partial<Limits>, now = "2026-12-21", list = all) =>
    planRetention(list, { count: 0, days: 0, gigabytes: 0, ...limits }, day(now)).remove.map((b) =>
      momentOf(b.name)!.toISOString().slice(0, 10),
    );

  it("keeps everything when every limit is 0", () => expect(removed({}, "2030-01-01")).toEqual([]));

  it("removes by number, by age and by size, each limit by itself", () => {
    expect(removed({ count: 2 })).toEqual(["2026-12-01", "2026-11-01"]);
    expect(removed({ days: 30 })).toEqual(["2026-11-01"]);
    // One picture for all four: 500 MB with the newest dump, then 100 MB for each older one.
    expect(removed({ gigabytes: 0.7 })).toEqual(["2026-11-01"]);
    expect(removed({ gigabytes: 0.6 })).toEqual(["2026-12-01", "2026-11-01"]);
  });

  it("applies the limits together: the first one reached counts", () => {
    expect(removed({ count: 3, days: 365, gigabytes: 0.6 })).toEqual(["2026-12-01", "2026-11-01"]);
    expect(removed({ count: 1, days: 365, gigabytes: 9 })).toEqual([
      "2026-12-20",
      "2026-12-01",
      "2026-11-01",
    ]);
  });

  it("removes everything older than the backup that reached the size, even a smaller one", () => {
    const big = made("2026-12-20", [{ key: "media/video.mp4", size: 900 * MB }]);
    const list = [made("2026-12-21", []), big, made("2026-12-01", [])];
    expect(removed({ gigabytes: 0.5 }, "2026-12-21", list)).toEqual(["2026-12-20", "2026-12-01"]);
  });

  it("never removes the newest backup, whatever the limits say", () => {
    expect(removed({ count: 1, days: 1, gigabytes: 0.001 }, "2028-01-01")).toHaveLength(3);
    expect(removed({ days: 1 }, "2028-01-01", [all[3]!])).toEqual([]);
    // The newest one may be somewhere else already ("Delete after S3 upload"): then the limits hold for all that is here.
    const limits = { count: 0, days: 30, gigabytes: 0 };
    expect(planRetention(all, limits, day("2028-01-01"), "studio-20271231-023000").remove).toHaveLength(4);
  });
});

describe("object keys", () => {
  it("accepts normal keys and refuses ones that could leave the backup folder", () => {
    expect(isSafeKey("media/gridora/abc-123.png")).toBe(true);
    for (const bad of ["../etc/passwd", "/abs", "a/../b", "a\\b", "", "a\0b", "./x"])
      expect(isSafeKey(bad)).toBe(false);
  });
});
