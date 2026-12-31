import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settleRestored } from "../backup/settle";
import { activityLog, websiteKeys } from "../db/schema";
import { initLogger } from "../logging/logger";
import { TEST_SECRET } from "../testing/auth-fixture";
import { newWebsiteState } from "./guard";
import { answerPosts } from "./http";
import {
  countWorkingKeys,
  createWebsiteKey,
  endWebsiteKey,
  findWebsiteKey,
  hashWebsiteKey,
  isOwnKey,
  KEY_MESSAGES,
  keysAreSafeAt,
  listWebsiteKeys,
  pauseWebsiteAccess,
  websiteAccessPaused,
  workingKeysByApp,
} from "./keys";
import { ask, createWebsiteFixture, type WebsiteFixture } from "./testing";
import { cleanUpWebsiteCounts, keyNumbers, UsageMeter } from "./usage";

let fx: WebsiteFixture;
beforeAll(async () => {
  fx = await createWebsiteFixture();
});
afterAll(() => fx.auth.close());

const find = (key: string, now = fx.auth.clock.now) =>
  findWebsiteKey(fx.auth.db, hashWebsiteKey(TEST_SECRET, key), now);
const log = () => fx.auth.db.select().from(activityLog).where(like(activityLog.action, "website.%"));

describe("making a key", () => {
  it("gives it once and keeps only its hash and last four characters", async () => {
    const { id, key } = await fx.makeKey("shop", { name: "Shop website" });
    expect(key).toMatch(/^ivz_web_[A-Za-z0-9_-]{65}$/);
    const [row] = await fx.auth.db.select().from(websiteKeys).where(eq(websiteKeys.id, id));
    expect(JSON.stringify(row)).not.toContain(key.slice(8, 40));
    expect(row!.lastFour).toBe(key.slice(-4));
    expect(await find(key)).toEqual({ id, app: "shop", perMinute: 120, paused: false });
  });

  it("knows its own keys without the database", async () => {
    const { key } = await fx.makeKey();
    expect(isOwnKey(TEST_SECRET, key)).toBe(true);
    expect(isOwnKey("another-secret-of-another-studio-00000000", key)).toBe(false);
    for (const at of [8, 30, 51, 60]) {
      const other = key[at] === "A" ? "B" : "A";
      expect(isOwnKey(TEST_SECRET, key.slice(0, at) + other + key.slice(at + 1))).toBe(false);
    }
    expect(isOwnKey(TEST_SECRET, "")).toBe(false);
    expect(isOwnKey(TEST_SECRET, `${key}x`)).toBe(false);
  });

  it.each([
    [{ name: " " }, "name"],
    [{ name: "x".repeat(61) }, "name"],
    [{ app: "nothing" }, "app"],
    [{ app: 4 }, "app"],
    [{ perMinute: 121 }, "perMinute"],
    [{ days: 366 }, "days"],
    [{ days: 0 }, "days"],
    [{ days: undefined }, "days"],
    [{ days: "never" }, "days"],
  ])("refuses %j and names the field", async (wrong, field) => {
    const before = await fx.auth.db.$count(websiteKeys);
    const result = await createWebsiteKey({ ...fx.auth.deps, db: fx.auth.db }, fx.owner, {
      name: "A",
      app: "shop",
      perMinute: 60,
      days: 90,
      ...wrong,
    });
    expect(result).toMatchObject({ ok: false, status: 400, field });
    expect(await fx.auth.db.$count(websiteKeys)).toBe(before);
  });

  it("needs https, except on this computer", async () => {
    expect(
      [
        "https://studio.example.com",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://[::1]:3000",
        "http://studio.localhost",
        "http://studio.example.com",
        "http://localhost.example.com",
        "http://192.168.1.4:3000",
      ].map(keysAreSafeAt),
    ).toEqual([true, true, true, true, true, false, false, false]);
    expect(
      await createWebsiteKey({ ...fx.auth.deps, appUrl: "http://studio.example.com" }, fx.owner, {
        name: "A",
        app: "shop",
        perMinute: 60,
        days: 90,
      }),
    ).toMatchObject({ ok: false, status: 409, message: KEY_MESSAGES.https });
  });
});

describe("ending and pausing", () => {
  it("ends one key for good and leaves the others", async () => {
    const [first, second] = [await fx.makeKey(), await fx.makeKey()];
    expect(await endWebsiteKey(fx.auth.deps, fx.owner, first.id)).toEqual({ ok: true });
    expect(await find(first.key)).toBeNull();
    expect(await find(second.key)).not.toBeNull();
    expect(await endWebsiteKey(fx.auth.deps, fx.owner, first.id)).toMatchObject({ status: 404 });
    expect(await endWebsiteKey(fx.auth.deps, fx.owner, "x")).toMatchObject({ status: 404 });
    expect((await listWebsiteKeys(fx.auth.deps)).map((k) => k.id)).not.toContain(first.id);
  });

  it("refuses a key past its last day but keeps it in the list", async () => {
    const { id, key } = await fx.makeKey("shop", { days: 1 });
    const later = new Date(fx.auth.clock.now.getTime() + 86_400_000);
    expect(await find(key)).not.toBeNull();
    expect(await find(key, later)).toBeNull();
    const listed = await listWebsiteKeys({ db: fx.auth.db, now: () => later });
    expect(listed.find((k) => k.id === id)).toMatchObject({ expired: true, lastUsedAt: null });
  });

  it("lets a key without a last day work until it is ended", async () => {
    const { id, key } = await fx.makeKey("shop", { days: null });
    const later = new Date(fx.auth.clock.now.getTime() + 20 * 365 * 86_400_000);
    expect(await find(key, later)).toEqual({ id, app: "shop", perMinute: 120, paused: false });
    const listed = await listWebsiteKeys({ db: fx.auth.db, now: () => later });
    expect(listed.find((k) => k.id === id)).toMatchObject({ expired: false, expiresAt: null });
    expect(await countWorkingKeys(fx.auth.db, later, "shop")).toBe(1);
    expect(await workingKeysByApp(fx.auth.db, later)).toEqual(new Map([["shop", 1]]));
    const [made] = (await log()).filter((r) => r.targetId === id);
    expect(made!.details).toEqual({ perMinute: 120, endsAt: null });
    await endWebsiteKey(fx.auth.deps, fx.owner, id);
    expect(await find(key)).toBeNull();
    expect(await countWorkingKeys(fx.auth.db, later, "shop")).toBe(0);
    expect(await workingKeysByApp(fx.auth.db, later)).toEqual(new Map());
  });

  it("pauses and resumes without touching keys, and logs each once", async () => {
    const { key } = await fx.makeKey();
    const before = (await log()).length;
    await pauseWebsiteAccess(fx.auth.db, fx.owner, false);
    expect((await log()).length).toBe(before);
    await pauseWebsiteAccess(fx.auth.db, fx.owner, true);
    await pauseWebsiteAccess(fx.auth.db, fx.owner, true);
    expect(await websiteAccessPaused(fx.auth.db)).toBe(true);
    expect((await find(key))!.paused).toBe(true);
    await pauseWebsiteAccess(fx.auth.db, fx.owner, false);
    expect((await find(key))!.paused).toBe(false);
    expect((await log()).slice(before).map((r) => r.action)).toEqual(["website.paused", "website.resumed"]);
  });

  it("goes on working when the member who made the key is gone", async () => {
    const memberId = await fx.auth.addMember("second@example.com");
    const made = await createWebsiteKey(
      fx.auth.deps,
      { ...fx.owner, memberId },
      { name: "A", app: "shop", perMinute: 60, days: 90 },
    );
    await fx.auth.temp.sql`delete from members where id = ${memberId}`;
    expect(await find((made as { key: string }).key)).not.toBeNull();
  });

  it("writes who did it, and never the key", async () => {
    const { id, key } = await fx.makeKey("notes", { name: "Notes website" });
    await endWebsiteKey(fx.auth.deps, fx.owner, id);
    const rows = await fx.auth.db
      .select()
      .from(activityLog)
      .where(and(like(activityLog.action, "website.%"), eq(activityLog.targetId, id)));
    expect(rows.map((r) => [r.action, r.actorName, r.targetLabel, r.appSlug])).toEqual([
      ["website.key_created", "Olga Owner", "Notes website", "notes"],
      ["website.key_ended", "Olga Owner", "Notes website", "notes"],
    ]);
    expect(JSON.stringify(rows)).not.toContain(key.slice(8, 40));
  });
});

describe("after a backup was restored", () => {
  it("does not bring back an ended key or end a pause", async () => {
    const restored = await createWebsiteFixture();
    try {
      const [live, ended] = [await fx.makeKey(), await fx.makeKey()];
      const rows = await fx.auth.db.select().from(websiteKeys);
      await restored.auth.db.insert(websiteKeys).values(rows.map((r) => ({ ...r, createdBy: null })));
      await endWebsiteKey(fx.auth.deps, fx.owner, ended.id);
      await pauseWebsiteAccess(fx.auth.db, fx.owner, true);
      await settleRestored(restored.auth.db, fx.auth.clock.now, fx.auth.db);
      const ids = (await listWebsiteKeys(restored.auth.deps)).map((k) => k.id);
      expect(ids).toContain(live.id);
      expect(ids).not.toContain(ended.id);
      expect(await websiteAccessPaused(restored.auth.db)).toBe(true);
    } finally {
      await pauseWebsiteAccess(fx.auth.db, fx.owner, false);
      await restored.auth.close();
    }
  });
});

describe("the key itself", () => {
  it("is in no table, log line or answer after it was made, used, refused and ended", async () => {
    const lines: string[] = [];
    initLogger({
      service: "web",
      level: "trace",
      destination: { write: (line: string) => void lines.push(line) },
    });
    try {
      const { id, key } = await fx.makeKey();
      const usage = new UsageMeter();
      const deps = { ...fx.deps, state: newWebsiteState(usage) };
      const answers: string[] = [];
      const go = async (request: Request, app = "shop", more = {}) => {
        const res = await answerPosts({ ...deps, ...more }, request, app);
        answers.push(JSON.stringify([...res.headers]) + (await res.text()));
        return res.status;
      };
      expect(await go(ask("shop/posts", key))).toBe(200);
      expect(await go(ask("notes/posts", key), "notes")).toBe(404);
      expect(await go(ask(`shop/posts?key=${key}`))).toBe(401);
      expect(await go(ask("shop/posts", `${key}x`))).toBe(401);
      const failing = {
        select: () => {
          throw new Error(`Failed query\nparams: ${key}`);
        },
      };
      expect(await go(ask("shop/posts", key), "shop", { db: failing })).toBe(503);
      expect(lines.join("")).toContain("website.failed");
      await usage.flush(fx.auth.db);
      await endWebsiteKey(fx.auth.deps, fx.owner, id);
      expect(await go(ask("shop/posts", key))).toBe(401);

      const { sql } = fx.auth.temp;
      const tables = await sql<{ name: string }[]>`
        select format('%I.%I', schemaname, tablename) as name from pg_tables
        where schemaname not in ('pg_catalog', 'information_schema')`;
      expect(tables.length).toBeGreaterThan(30);
      const rows = await Promise.all(tables.map((t) => sql.unsafe(`select t::text as row from ${t.name} t`)));
      const everything = JSON.stringify(rows) + lines.join("") + answers.join("");
      expect(everything).toContain(id);
      expect(everything).not.toContain(key.slice(8, 40));
      expect(everything).not.toContain(key.slice(-22));
    } finally {
      initLogger({ service: "web" });
    }
  });
});

describe("numbers", () => {
  it("adds up what two processes counted and forgets after a day", async () => {
    const { id } = await fx.makeKey();
    const now = fx.auth.clock.now.getTime();
    const [one, two] = [new UsageMeter(), new UsageMeter()];
    for (let i = 0; i < 3; i++) one.add(id, "answered", now - i);
    two.add(id, "answered", now + 1000);
    two.add(id, "refused", now);
    two.add(id, "refused", now - 2 * 3_600_000);
    two.add(id, "answered", now - 25 * 3_600_000);
    await Promise.all([one.flush(fx.auth.db), two.flush(fx.auth.db)]);
    await one.flush(fx.auth.db);
    expect((await keyNumbers(fx.auth.db, [id], fx.auth.clock.now)).get(id)).toEqual({
      answered: 4,
      refused: 2,
      refusedLastHour: 1,
    });
    const listed = (await listWebsiteKeys(fx.auth.deps)).find((k) => k.id === id)!;
    expect(listed.lastUsedAt!.getTime()).toBe(now + 1000);
  });

  it("keeps what could not be written for the next time", async () => {
    const { id } = await fx.makeKey();
    const now = fx.auth.clock.now.getTime();
    const meter = new UsageMeter();
    meter.add(id, "answered", now);
    const away = { transaction: () => Promise.reject(new Error("away")) } as unknown as typeof fx.auth.db;
    await meter.flush(away);
    meter.add(id, "answered", now);
    await meter.flush(fx.auth.db);
    expect((await keyNumbers(fx.auth.db, [id], fx.auth.clock.now)).get(id)!.answered).toBe(2);
  });

  it("are deleted after 30 days", async () => {
    const { id } = await fx.makeKey();
    const now = fx.auth.clock.now.getTime();
    const meter = new UsageMeter();
    meter.add(id, "answered", now - 31 * 86_400_000);
    meter.add(id, "answered", now - 29 * 86_400_000);
    await meter.flush(fx.auth.db);
    expect(await cleanUpWebsiteCounts(fx.auth.db, fx.auth.clock.now)).toBe(1);
  });
});
