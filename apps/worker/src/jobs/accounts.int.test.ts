import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { socialAccounts } from "@studio/core/db/schema";
import { confirmPending, handleCallback, startConnect } from "@studio/networks/accounts/connect";
import { createAccountsFixture, type AccountsFixture } from "@studio/networks/accounts/testing";
import { ACCOUNTS_CHECK, ACCOUNTS_REFRESH, accountJobs } from "./accounts";
import { allJobs, createBoss, registerJobs } from "./index";

let fx: AccountsFixture;
let boss: PgBoss;
const lines: string[] = [];
beforeAll(async () => {
  fx = await createAccountsFixture();
  boss = createBoss(fx.auth.temp.url);
  await boss.start();
});
afterAll(async () => {
  await boss.stop({ graceful: false, timeout: 5000 });
  await fx.close();
});

describe("account jobs", () => {
  it("are part of allJobs and scheduled", () => {
    const names = allJobs().map((j) => j.name);
    expect(names).toEqual(expect.arrayContaining([ACCOUNTS_REFRESH, ACCOUNTS_CHECK]));
    expect(accountJobs().every((j) => j.schedule?.cron)).toBe(true);
  });

  it("are skipped, with the reason logged, when the account settings are missing", async () => {
    const registered = await registerJobs(
      boss,
      { blog: null, timeZone: "Europe/Berlin", accounts: null, log: (l) => lines.push(l) },
      accountJobs(),
    );
    expect(registered).toEqual([]);
    expect(lines.join("\n")).toContain("account settings are not available");
  });

  it("refresh job renews an X token that is about to expire; the check job flags revoked access", async () => {
    const start = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    const result = await handleCallback(fx.deps, "x", await fx.consent(start.url), fx.ownerSession);
    if (result.kind !== "pending") throw new Error("pending expected");
    await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: result.id,
      externalIds: ["1000000001"],
      apps: ["gridora"],
      company: false,
    });
    const [before] = await fx.auth.db.select().from(socialAccounts);
    fx.auth.clock.advance(3600_000 * 1.9);
    const ctx = {
      blog: null,
      timeZone: "Europe/Berlin",
      accounts: fx.deps,
      log: (l: string) => lines.push(l),
    };
    const [refresh, check] = accountJobs();
    await refresh!.handle(ctx, boss, []);
    const [after] = await fx.auth.db.select().from(socialAccounts);
    expect(after!.credentialsEnc).not.toBe(before!.credentialsEnc);
    expect(after!.tokenExpiresAt!.getTime()).toBeGreaterThan(before!.tokenExpiresAt!.getTime());
    expect(lines.some((l) => l.startsWith(`${ACCOUNTS_REFRESH}: refreshed 1`))).toBe(true);

    await fx.auth.db
      .update(socialAccounts)
      .set({ credentialsEnc: fx.deps.box.encryptJson({ accessToken: "revoked-token" }) });
    await check!.handle(ctx, boss, []);
    const [flagged] = await fx.auth.db.select().from(socialAccounts);
    expect(flagged!.status).toBe("reconnect_needed");
  });
});
