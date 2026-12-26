import { execFileSync } from "node:child_process";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTempDatabase } from "../testing/database";
import { bootstrap } from "../bootstrap";
import { createDb } from "../db/client";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { issueRecoveryCode } from "./recovery";
import { requestCode, verifyCode } from "./signin";

describe("Owner recovery code", () => {
  let fx: AuthFixture | undefined;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx?.close());

  it("signs the Owner in once, then never again", async () => {
    const issued = await issueRecoveryCode(fx!.deps);
    expect(issued.email).toBe("owner@example.com");
    expect(issued.code).toMatch(/^\d{6}$/);
    const first = await verifyCode(fx!.deps, { email: issued.email, code: issued.code });
    expect(first.result.ok).toBe(true);
    const again = await verifyCode(fx!.deps, { email: issued.email, code: issued.code });
    expect(again.result.ok).toBe(false);
  });

  it("is recorded in the activity log without the code", async () => {
    const issued = await issueRecoveryCode(fx!.deps);
    const rows = await fx!.temp.sql`select * from activity_log where action = 'signin.recovery_code_issued'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor_email).toBe("owner@example.com");
    expect(JSON.stringify(rows[0])).not.toContain(issued.code);
    expect(rows[0]!.details).toMatchObject({ source: "server console" });
  });

  it("expires after 10 minutes and voids an earlier emailed code", async () => {
    const out = await requestCode(fx!.deps, { email: "owner@example.com" });
    await out.settled;
    const emailed = fx!.mailer.lastCode("owner@example.com");
    const issued = await issueRecoveryCode(fx!.deps);
    if (emailed !== issued.code) {
      expect((await verifyCode(fx!.deps, { email: issued.email, code: emailed })).result.ok).toBe(false);
    }
    fx!.clock.advance(11 * 60_000);
    expect((await verifyCode(fx!.deps, { email: issued.email, code: issued.code })).result).toMatchObject({
      reason: "expired",
    });
  });

  it("is not blocked by the hourly request limit, so a locked-out Owner can still recover", async () => {
    for (let i = 0; i < 5; i++) await (await requestCode(fx!.deps, { email: "owner@example.com" })).settled;
    const issued = await issueRecoveryCode(fx!.deps);
    expect((await verifyCode(fx!.deps, { email: issued.email, code: issued.code })).result.ok).toBe(true);
  });

  it("refuses when there is no active Owner", async () => {
    await fx!.temp.sql`update members set status = 'suspended'`;
    await expect(issueRecoveryCode(fx!.deps)).rejects.toThrow(/No active Owner/);
  });
});

describe("pnpm studio:recovery-code", () => {
  it("prints a code from the server console that signs the Owner in", async () => {
    const temp = await createTempDatabase({ migrated: true });
    const handle = createDb(temp.url, 2);
    try {
      await bootstrap(handle.db, { ownerEmail: "owner@example.com" });
      const root = path.resolve(import.meta.dirname, "../../../..");
      const output = execFileSync(
        "pnpm",
        ["--filter", "@studio/web", "exec", "tsx", "scripts/recovery-code.ts"],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            ...process.env,
            DATABASE_URL: temp.url,
            NODE_ENV: "test",
            APP_URL: "http://localhost:3000",
            OWNER_EMAIL: "owner@example.com",
            ENCRYPTION_KEY: Buffer.from("test-only-encryption-key-32bytes").toString("base64"),
            AUTH_SECRET: "test-only-auth-secret-not-for-real-use-000",
            WORKSPACE_TIME_ZONE: "Europe/Berlin",
            SMTP_HOST: "localhost",
            MAIL_FROM: "Pressizo <studio@example.com>",
            S3_ENDPOINT: "http://localhost:9000",
            S3_BUCKET: "x",
            S3_ACCESS_KEY_ID: "x",
            S3_SECRET_ACCESS_KEY: "x",
          },
        },
      );
      const code = output.match(/\b(\d{6})\b/)?.[1];
      expect(code).toBeDefined();
      expect(output).toContain("owner@example.com");
      const logged =
        await temp.sql`select count(*)::int as n from activity_log where action = 'signin.recovery_code_issued'`;
      expect(logged[0]!.n).toBe(1);
      const { verifyCode: verify } = await import("./signin");
      const result = await verify(
        {
          db: handle.db,
          secret: "test-only-auth-secret-not-for-real-use-000",
          appUrl: "http://localhost:3000",
          trustProxy: false,
          mailer: { send: async () => undefined },
        },
        { email: "owner@example.com", code: code! },
      );
      expect(result.result.ok).toBe(true);
    } finally {
      await handle.sql.end();
      await temp.drop();
    }
  }, 60_000);
});
