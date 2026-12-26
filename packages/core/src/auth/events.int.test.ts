import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { handleSignOut } from "./http";
import { requestCode, verifyCode } from "./signin";
import { lookupSession } from "./sessions";

type Row = {
  action: string;
  at: Date;
  actor_email: string | null;
  member_id: string | null;
  ip: string | null;
  details: Record<string, unknown>;
  target_label: string | null;
  target_id: string | null;
};

describe("sign-in events in the activity log", () => {
  let fx: AuthFixture;
  const codes: string[] = [];
  const IP = "203.0.113.44";

  beforeAll(async () => {
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  const log = async (action: string) =>
    (await fx.temp.sql<
      Row[]
    >`select action, at, actor_email, member_id, ip, details, target_label, target_id from activity_log where action = ${action} order by id`) as unknown as Row[];
  const wrongFor = (c: string) => (c === "000000" ? "000001" : "000000");

  it("records a code request with time, address and IP, and not the code", async () => {
    await (
      await requestCode(fx.deps, { email: "owner@example.com", ip: IP })
    ).settled;
    codes.push(fx.mailer.lastCode("owner@example.com"));
    const [row] = await log("signin.code_requested");
    expect(row).toMatchObject({ actor_email: "owner@example.com", ip: IP, member_id: fx.ownerId });
    expect(Math.abs(row!.at.getTime() - Date.now())).toBeLessThan(60_000); // stamped by the database clock
  });

  it("records a request for an unknown address too, with no member attached", async () => {
    await (
      await requestCode(fx.deps, { email: "nobody@example.com", ip: IP })
    ).settled;
    const rows = await log("signin.code_requested");
    const stranger = rows.find((r) => r.actor_email === "nobody@example.com");
    expect(stranger).toMatchObject({ ip: IP, member_id: null });
  });

  it("records a failed entry with address, time and IP, and not the code entered", async () => {
    const entered = wrongFor(codes[0]!);
    await verifyCode(fx.deps, { email: "owner@example.com", code: entered, ip: IP });
    const [row] = await log("signin.failed");
    expect(row).toMatchObject({ actor_email: "owner@example.com", ip: IP });
    expect(Math.abs(row!.at.getTime() - Date.now())).toBeLessThan(60_000); // stamped by the database clock
    expect(row!.details).toEqual({ reason: "wrong" });
    expect(JSON.stringify(row)).not.toContain(`"${entered}"`);
  });

  it("records a successful sign-in with the session it created", async () => {
    const out = await verifyCode(fx.deps, { email: "owner@example.com", code: codes[0]!, ip: IP });
    expect(out.result.ok).toBe(true);
    const [row] = await log("signin.succeeded");
    expect(row).toMatchObject({ actor_email: "owner@example.com", ip: IP, member_id: fx.ownerId });
    expect(row!.target_id).toBeTruthy();
    if (out.result.ok) {
      expect(JSON.stringify(row)).not.toContain(out.result.token);
      (globalThis as { __token?: string }).__token = out.result.token;
    }
  });

  it("records a lockout and the refused attempts after it", async () => {
    const email = "owner@example.com";
    for (let round = 0; round < 2; round++) {
      await (
        await requestCode(fx.deps, { email, ip: IP })
      ).settled;
      const code = fx.mailer.lastCode(email);
      codes.push(code);
      for (let i = 0; i < 5; i++) await verifyCode(fx.deps, { email, code: wrongFor(code), ip: IP });
    }
    const [lock] = await log("signin.lockout");
    expect(lock).toMatchObject({ actor_email: email, ip: IP, member_id: fx.ownerId });
    expect(lock!.details).toEqual({ minutes: 15 });
    await verifyCode(fx.deps, { email, code: "123456", ip: IP });
    const failures = await log("signin.failed");
    expect(failures.at(-1)!.details).toEqual({ reason: "locked" });
  });

  it("records a sign-out with the member, the session and the IP", async () => {
    const token = (globalThis as { __token?: string }).__token!;
    const found = await lookupSession(fx.deps, token);
    const res = await handleSignOut(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/auth/sign-out`, {
        method: "POST",
        headers: {
          origin: fx.deps.appUrl,
          cookie: `${SESSION_COOKIE}=${token}`,
          "x-csrf-token": csrfTokenFor(found!.session.csrfSecret),
          "x-forwarded-for": IP,
        },
      }),
    );
    expect(res.status).toBe(200);
    const [row] = await log("signin.signed_out");
    expect(row).toMatchObject({ actor_email: "owner@example.com", ip: IP, member_id: fx.ownerId });
    expect(row!.target_id).toBe(found!.session.id);
  });

  it("never holds a code, a token or a hash anywhere in the log", async () => {
    const all = JSON.stringify(await fx.temp.sql`select * from activity_log`);
    for (const code of codes) expect(all).not.toContain(`"${code}"`);
    expect(all).not.toMatch(/[0-9a-f]{64}/);
    const token = (globalThis as { __token?: string }).__token!;
    expect(all).not.toContain(token);
  });

  it("the log cannot be edited afterwards", async () => {
    await expect(fx.temp.sql`update activity_log set ip = null`).rejects.toThrow(/append-only/);
  });
});
