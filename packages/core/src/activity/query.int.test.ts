import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { activityLog, activityWords, apps, members, roles } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { actorName } from "./actor";
import {
  activityBefore,
  activityFilterOptions,
  activityQuery,
  COUNT_LIMIT,
  exportActivity,
  PAGE_SIZE,
  parseActivityParams,
  queryActivity,
  type ActivityFilter,
  type ActivityPlace,
} from "./query";

const TZ = "Europe/Berlin";
const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BEN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const session = (appScope: string[] | null): GuardSession =>
  ({
    member: { id: "x", appScope },
    role: { permissions: ["workspace.activity"] },
    preview: null,
  }) as unknown as GuardSession;

describe("activity log queries", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
    const row = (
      at: string,
      memberId: string,
      name: string,
      action: string,
      app: string | null,
      label = "",
    ) => ({
      at: new Date(at),
      memberId,
      actorName: name,
      actorEmail: `${name.toLowerCase()}@example.com`,
      action,
      appSlug: app,
      targetLabel: label,
    });
    await fx.db.insert(activityLog).values([
      row("2030-11-30T22:30:00Z", ADA, "Ada", "signin.succeeded", null), // 23:30 Berlin, 30 Nov
      row("2030-12-01T10:00:00Z", ADA, "Ada", "post.made_visible", "gridora", "First post"),
      row("2030-12-02T10:00:00Z", BEN, "Ben", "post.made_visible", "gridora", "Second post"),
      row("2030-12-03T10:00:00Z", BEN, "Ben", "access.refused", "other", "POST /api/posts/x/publish"),
      row("2030-12-31T22:59:00Z", ADA, "Ada", "signin.succeeded", null), // 23:59 Berlin, 31 Dec
      row("2030-12-31T23:30:00Z", BEN, "Ben", "signin.succeeded", null), // 00:30 Berlin, 1 Jan
    ]);
  });
  afterAll(async () => fx.close());

  const run = (filter: ActivityFilter, place: ActivityPlace = null, scope: string[] | null = null) =>
    queryActivity(fx.db, session(scope), { from: "2030-01-01", ...filter }, place, TZ);
  const labels = (r: Awaited<ReturnType<typeof run>>) => r.rows.map((x) => `${x.actorName}:${x.action}`);

  it("lists newest first", async () => {
    const result = await run({});
    expect(result.total).toBe(6);
    expect(result.rows.map((r) => r.at.toISOString())).toEqual(
      [...result.rows.map((r) => r.at.toISOString())].sort().reverse(),
    );
    expect(labels(result)[0]).toBe("Ben:signin.succeeded");
  });

  it("filters by member", async () => {
    const result = await run({ memberId: BEN });
    expect(labels(result)).toEqual(["Ben:signin.succeeded", "Ben:access.refused", "Ben:post.made_visible"]);
  });

  it("filters by action and by app, alone and together", async () => {
    expect((await run({ action: "post.made_visible" })).total).toBe(2);
    expect((await run({ app: "other" })).total).toBe(1);
    expect(labels(await run({ action: "post.made_visible", memberId: ADA }))).toEqual([
      "Ada:post.made_visible",
    ]);
    expect((await run({ action: "signin.succeeded", app: "gridora" })).total).toBe(0);
  });

  it("filters by date in the workspace time zone, both ends inclusive", async () => {
    // December in Berlin (UTC+1): from 23:00Z on 30 Nov up to, not including, 23:00Z on 31 Dec.
    const december = await run({ from: "2030-12-01", to: "2030-12-31" });
    expect(december.total).toBe(4);
    expect(december.rows.some((r) => r.at.toISOString() === "2030-12-31T23:30:00.000Z")).toBe(false);
    expect(december.rows.some((r) => r.at.toISOString() === "2030-11-30T22:30:00.000Z")).toBe(false);
    expect(december.rows.some((r) => r.at.toISOString() === "2030-12-31T22:59:00.000Z")).toBe(true);
    expect((await run({ from: "2030-12-02", to: "2030-12-02" })).total).toBe(1);
    expect((await run({ from: "2031-01-01" })).total).toBe(1);
    expect((await run({ to: "2030-11-30" })).total).toBe(1);
  });

  it("Ben's December: one member and one month together", async () => {
    const result = await run({ memberId: BEN, from: "2030-12-01", to: "2030-12-31" });
    expect(labels(result)).toEqual(["Ben:access.refused", "Ben:post.made_visible"]);
  });

  it("a viewer limited to some apps sees only entries of those apps", async () => {
    const result = await run({}, null, ["gridora"]);
    expect(result.total).toBe(2);
    expect(result.rows.every((r) => r.appSlug === "gridora")).toBe(true);
    const options = await activityFilterOptions(fx.db, session(["gridora"]));
    expect(options.apps).toEqual([{ slug: "gridora", name: "gridora" }]);
    expect(options.members.map((m) => m.label)).toEqual(expect.arrayContaining(["Ada", "Ben"]));
  });

  it("offers filter values that exist, sorted", async () => {
    const options = await activityFilterOptions(fx.db, session(null));
    expect(options.members.filter((m) => [ADA, BEN].includes(m.id))).toEqual([
      { id: ADA, label: "Ada" },
      { id: BEN, label: "Ben" },
    ]);
    expect(options.actions).toEqual(
      expect.arrayContaining(["access.refused", "post.made_visible", "signin.succeeded"]),
    );
    expect([...options.actions]).toEqual([...options.actions].sort());
    expect(options.apps.map((a) => a.slug)).toEqual(["gridora", "other"]);
  });

  it("looks up the member and the app of an entry, and leaves the entry as it was stored", async () => {
    const [role] = await fx.db.select({ id: roles.id }).from(roles).limit(1);
    const [cleo] = await fx.db
      .insert(members)
      .values({ email: "cleo@example.com", name: "Cleo", roleId: role!.id })
      .returning({ id: members.id });
    await fx.db.insert(apps).values({ slug: "harbour", name: "Harbour" });
    await fx.db.insert(activityLog).values([
      {
        at: new Date("2029-05-01T10:00:00Z"),
        memberId: cleo!.id,
        action: "github.app_created",
        appSlug: "harbour",
      },
      {
        at: new Date("2029-05-02T10:00:00Z"),
        action: "social.delivery_published",
        appSlug: "gone",
      },
    ]);
    const { rows } = await run({ from: "2029-05-01", to: "2029-05-02" });
    expect(rows.map((r) => [actorName(r), r.appName, r.actorName])).toEqual([
      ["The Studio", null, null],
      ["Cleo", "Harbour", null],
    ]);
    const options = await activityFilterOptions(fx.db, session(null));
    expect(options.members).toContainEqual({ id: cleo!.id, label: "Cleo" });
    expect(options.apps).toEqual(
      expect.arrayContaining([
        { slug: "gone", name: "gone" },
        { slug: "harbour", name: "Harbour" },
      ]),
    );
  });

  it("pages from an entry on, in both directions, without repeating or missing one", async () => {
    // Every third entry shares its time with the one before, as entries of one transaction do.
    const rows = Array.from({ length: 2 * PAGE_SIZE + 5 }, (_, i) => ({
      at: new Date(Date.UTC(2030, 5, 1, 0, i - (i % 3 === 2 ? 1 : 0))),
      memberId: ADA,
      actorName: "Ada",
      action: "bulk.test",
      appSlug: i % 2 ? "gridora" : "other",
    }));
    await fx.db.insert(activityLog).values(rows);
    const all = (await exportActivity(fx.db, session(null), { action: "bulk.test" }, TZ)).rows.map(
      (r) => r.id,
    );
    expect(all).toHaveLength(2 * PAGE_SIZE + 5);

    for (const scope of [null, ["gridora", "other"]]) {
      const ids = (r: Awaited<ReturnType<typeof run>>) => r.rows.map((x) => x.id);
      const page = (place: ActivityPlace) => run({ action: "bulk.test" }, place, scope);
      const first = await page(null);
      expect(first).toMatchObject({ total: 2 * PAGE_SIZE + 5, capped: false, newer: null });
      const second = await page({ before: first.older! });
      const third = await page({ before: second.older! });
      expect([...ids(first), ...ids(second), ...ids(third)]).toEqual(all);
      expect(third.older).toBeNull();
      expect(ids(await page({ after: third.newer! }))).toEqual(ids(second));
      // Back at the newest entries there is nothing newer to go to.
      const back = await page({ after: second.newer! });
      expect(ids(back)).toEqual(ids(first));
      expect(back.newer).toBeNull();
    }
    // An entry that is not in the log, or one with nothing older, leads to the newest entries.
    expect((await run({ action: "bulk.test" }, { before: 999_999_999 })).newer).toBeNull();
    expect((await run({ action: "bulk.test" }, { before: all.at(-1)! })).rows[0]!.id).toBe(all[0]);
  });

  it("finds entries by words in the target, the person, their address or the IP address", async () => {
    await fx.db.insert(activityLog).values([
      {
        at: new Date("2028-01-01T10:00:00Z"),
        action: "post.saved",
        targetLabel: "100% Summer_Guide",
        appSlug: "gridora",
      },
      { at: new Date("2028-01-02T10:00:00Z"), action: "signin.failed", actorEmail: "stranger@example.com" },
      {
        at: new Date("2028-01-03T10:00:00Z"),
        action: "access.refused",
        actorName: "Zoë Quill",
        ip: "203.0.113.77",
      },
    ]);
    const found = async (words: string, scope: string[] | null = null) =>
      (await run({ from: "2028-01-01", to: "2028-12-31", words }, null, scope)).rows.map((r) => r.action);
    expect(await found("summer_guide")).toEqual(["post.saved"]);
    expect(await found("STRANGER@")).toEqual(["signin.failed"]);
    expect(await found("zoë qu")).toEqual(["access.refused"]);
    expect(await found("203.0.113.77")).toEqual(["access.refused"]);
    // Signs that mean "anything" to the database are plain characters here.
    expect(await found("100%")).toEqual(["post.saved"]);
    expect(await found("summerXguide")).toEqual([]);
    expect(await found("sum%guide")).toEqual([]);
    expect(await found("stranger", ["gridora"])).toEqual([]);
  });

  it("stops counting at the limit and says so", async () => {
    await fx.db.execute(sql`insert into activity_log (at, action, app_slug)
      select timestamptz '2027-01-01 00:00:00+00' + g * interval '1 second', 'bulk.many', 'gridora'
      from generate_series(1, ${COUNT_LIMIT + 1}::int) g`);
    for (const scope of [null, ["gridora", "other"]]) {
      const many = await run({ from: "2027-01-01", action: "bulk.many" }, null, scope);
      expect(many).toMatchObject({ total: COUNT_LIMIT, capped: true });
      const exact = await run({ from: "2027-01-01", to: "2027-01-01", action: "bulk.many" }, null, scope);
      expect(exact.capped).toBe(true);
    }
  });

  it("a tool reads on from the entry it saw last", async () => {
    const read = (before: number | null) =>
      activityBefore(fx.db, session(["gridora", "other"]), { action: "bulk.test" }, before, 30, TZ);
    const one = await read(null);
    const two = await read(one.at(-1)!.id);
    expect(new Set([...one, ...two].map((r) => r.id)).size).toBe(60);
    expect(two[0]!.at.getTime()).toBeLessThanOrEqual(one.at(-1)!.at.getTime());
  });

  it("reads single entries from an index, never the whole log", async () => {
    // The menus, a page and the search each have an index. Without sequential scans allowed the plan shows which.
    const names = (await fx.db.execute(
      sql`select indexname from pg_indexes where tablename = 'activity_log' order by 1`,
    )) as unknown as { indexname: string }[];
    expect(Array.from(names, (n) => n.indexname)).toEqual(
      expect.arrayContaining([
        "activity_log_action_idx",
        "activity_log_app_action_idx",
        "activity_log_app_idx",
        "activity_log_app_member_idx",
        "activity_log_at_idx",
        "activity_log_member_idx",
        "activity_log_target_idx",
        "activity_log_words_idx",
      ]),
    );
    const plan = await fx.db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      return tx.execute(
        sql`explain select id from activity_log where ${activityWords} ilike ${"%summer guide%"}`,
      );
    });
    expect(JSON.stringify(plan)).toContain("activity_log_words_idx");
  });

  it("an empty result is a normal answer", async () => {
    expect(await run({ action: "nothing.like.this" })).toMatchObject({
      total: 0,
      capped: false,
      rows: [],
      newer: null,
      older: null,
    });
  });
});

describe("filter parameters", () => {
  const params = (s: string) => parseActivityParams(new URLSearchParams(s));
  it("reads valid values and writes them back", () => {
    const parsed = params(
      `member=${ADA}&action=post.made_visible&app=gridora&from=2030-12-01&to=2030-12-31&q=+Spring+guide+&before=3`,
    );
    expect(parsed.place).toEqual({ before: 3 });
    expect(parsed.filter).toEqual({
      memberId: ADA,
      action: "post.made_visible",
      app: "gridora",
      from: "2030-12-01",
      to: "2030-12-31",
      words: "Spring guide",
    });
    expect(activityQuery(parsed.filter, { after: 2 })).toBe(
      `member=${ADA}&action=post.made_visible&app=gridora&from=2030-12-01&to=2030-12-31&q=Spring+guide&after=2`,
    );
    expect(params("after=7").place).toEqual({ after: 7 });
  });
  it("needs three letters or digits to search, because fewer cannot use the index", () => {
    for (const q of ["ab", "%%%%", "- a -", " ", "x".repeat(81), "abc\u0000"])
      expect(params(`q=${encodeURIComponent(q)}`).filter).toEqual({});
    expect(params("q=10.0.0.5").filter).toEqual({ words: "10.0.0.5" });
  });
  it("drops anything malformed instead of passing it to the database", () => {
    const parsed = params(
      `member=not-a-uuid&action=${encodeURIComponent("x'; drop table")}&from=2030-13-40&to=yesterday&before=-4`,
    );
    expect(parsed.filter).toEqual({});
    expect(parsed.place).toBeNull();
    // Links from before entries were paged by entry open the newest ones.
    for (const old of ["page=3", "before=abc", "before=1e9", "before=99999999999999999999"])
      expect(params(old).place).toBeNull();
    expect(params("from=2030-02-30").filter).toEqual({});
  });
});

describe("CSV export equals the filtered list", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
    const rows = Array.from({ length: 7 }, (_, i) => ({
      at: new Date(Date.UTC(2030, 11, 1 + i, 10)),
      memberId: i % 2 === 0 ? ADA : BEN,
      actorName: i % 2 === 0 ? "Ada" : "=Ben",
      actorEmail: i % 2 === 0 ? "ada@example.com" : "ben@example.com",
      action: i < 5 ? "post.made_visible" : "access.refused",
      appSlug: "gridora",
      targetLabel: `Entry ${i}, "quoted"`,
    }));
    await fx.db.insert(activityLog).values(rows);
  });
  afterAll(async () => fx.close());

  it("has exactly the entries of the filter, in the same order", async () => {
    const filter: ActivityFilter = { memberId: ADA, from: "2030-12-01", to: "2030-12-31" };
    const { buildActivityCsv } = await import("./csv");
    const listed = await queryActivity(fx.db, session(null), filter, null, TZ);
    const exported = await buildActivityCsv(fx.db, session(null), filter, TZ);
    expect(exported.count).toBe(listed.total);
    expect(exported.truncated).toBe(false);
    const lines = exported.csv.trim().split("\r\n").slice(1);
    expect(lines).toHaveLength(listed.rows.length);
    listed.rows.forEach((r, i) => expect(lines[i]!.startsWith(r.at.toISOString())).toBe(true));
    expect(lines.every((l) => l.includes("Ada"))).toBe(true);
  });

  it("a filter by member and action leaves out everything else, and formula-looking names are defused", async () => {
    const { buildActivityCsv } = await import("./csv");
    const exported = await buildActivityCsv(
      fx.db,
      session(null),
      { memberId: BEN, action: "access.refused" },
      TZ,
    );
    expect(exported.count).toBe(1);
    expect(exported.csv).toContain("'=Ben");
    expect(exported.csv).not.toContain(",=Ben");
  });

  it("respects a viewer's app scope", async () => {
    const { buildActivityCsv } = await import("./csv");
    const exported = await buildActivityCsv(fx.db, session(["nothing-here"]), {}, TZ);
    expect(exported.count).toBe(0);
    expect(exported.csv.trim().split("\r\n")).toHaveLength(1);
  });
});
