import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socialAccountApps, socialAccounts } from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { pauseQueue, resumeQueue } from "../publishing/queue";
import { setAccountSlots } from "../schedule/slots";
import { disconnectAccount } from "./disconnect";
import { changeLinks, getAccountView, listAccounts, visibleAccountIds } from "./accounts";
import { confirmPending, handleCallback, startConnect, type Session } from "./connect";
import { createAccountsFixture, type AccountsFixture } from "./testing";
import type { NetworkId } from "../media-limits";

let fx: AccountsFixture;
beforeAll(async () => {
  fx = await createAccountsFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialAccounts);
});

async function connect(
  network: NetworkId,
  session: Session,
  scope: string[] | null,
  links: { apps: string[]; company: boolean },
) {
  const start = await startConnect(fx.deps, network, session);
  if (!start.ok) throw new Error(start.message);
  const result = await handleCallback(fx.deps, network, await fx.consent(start.url), session);
  if (result.kind !== "pending") throw new Error(JSON.stringify(result));
  return confirmPending(fx.deps, fx.actor, scope, session, {
    id: result.id,
    externalIds:
      { x: ["1000000001"], threads: ["400000000000001"], youtube: ["UCmockchannel0000000001"] }[
        network as string
      ] ?? [],
    ...links,
  });
}

/** Owner connects X for Gridora, LinkedIn page for Stackly and Threads for the whole company. */
async function seed() {
  const choose = async (network: NetworkId, id: string, links: { apps: string[]; company: boolean }) => {
    const start = await startConnect(fx.deps, network, fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    const result = await handleCallback(fx.deps, network, await fx.consent(start.url), fx.ownerSession);
    if (result.kind !== "pending") throw new Error(JSON.stringify(result));
    const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: result.id,
      externalIds: [id],
      ...links,
    });
    if (!done.ok) throw new Error(done.message);
    return done.accounts[0]!;
  };
  return {
    x: await choose("x", "1000000001", { apps: ["gridora"], company: false }),
    page: await choose("linkedin", "urn:li:organization:5000001", { apps: ["stackly"], company: false }),
    threads: await choose("threads", "400000000000001", { apps: [], company: true }),
  };
}

describe("accounts belong to apps", () => {
  it("scoped Social manager: accounts linked to Gridora and those of the company are offered in the composer", async () => {
    const accounts = await seed();
    const gridora = await fx.addSocialManager("gridora-manager@example.com", ["gridora"]);
    const scope = ["gridora"];
    const listed = await listAccounts(fx.deps, scope);
    expect(listed.map((a) => a.id).sort()).toEqual([accounts.x.id, accounts.threads.id].sort());
    expect((await visibleAccountIds(fx.deps, scope)).sort()).toEqual(
      [accounts.x.id, accounts.threads.id].sort(),
    );
    // Out-of-scope accounts are not found, not "forbidden": their existence is not revealed.
    expect(await getAccountView(fx.deps, scope, accounts.page.id)).toBeNull();
    // Theirs to change is only the account of their app.
    expect(await getAccountView(fx.deps, scope, accounts.x.id)).toMatchObject({ manageable: true });
    expect(await getAccountView(fx.deps, scope, accounts.threads.id)).toMatchObject({
      company: true,
      manageable: false,
      apps: [],
    });
    // The member with every app sees all three, and the company one is marked.
    const all = await listAccounts(fx.deps, null);
    expect(all).toHaveLength(3);
    expect(all.find((a) => a.id === accounts.threads.id)).toMatchObject({ company: true, apps: [] });
    void gridora;
  });

  it("a scoped member only sees their own apps on an account that is shared, and cannot link outside their scope or to the company", async () => {
    const { x } = await seed();
    const both = await changeLinks(fx.deps, fx.actor, null, x.id, {
      apps: ["gridora", "stackly"],
      company: false,
    });
    expect(both.ok).toBe(true);
    const scope = ["gridora"];
    expect((await getAccountView(fx.deps, scope, x.id))!.apps).toEqual(["gridora"]);
    expect(
      await changeLinks(fx.deps, fx.actor, scope, x.id, { apps: ["gridora", "stackly"], company: false }),
    ).toMatchObject({
      ok: false,
      code: "link_outside_scope",
    });
    expect(
      await changeLinks(fx.deps, fx.actor, scope, x.id, { apps: ["gridora"], company: true }),
    ).toMatchObject({
      ok: false,
      code: "company_needs_all_apps",
    });
  });

  it("a scoped member's change keeps links outside their scope; an account always keeps at least one link", async () => {
    const { x } = await seed();
    await changeLinks(fx.deps, fx.actor, null, x.id, { apps: ["gridora", "stackly"], company: false });
    const scope = ["gridora"];
    expect(await changeLinks(fx.deps, fx.actor, scope, x.id, { apps: [], company: false })).toMatchObject({
      ok: true,
    });
    const links = await fx.auth.db.select().from(socialAccountApps);
    expect(links.filter((l) => l.accountId === x.id).map((l) => l.appSlug)).toEqual(["stackly"]);
    // The member's own view no longer has the account: it is not theirs any more.
    expect(await getAccountView(fx.deps, scope, x.id)).toBeNull();
    // Unscoped member removing the last link is refused.
    await changeLinks(fx.deps, fx.actor, null, x.id, { apps: ["stackly"], company: false });
    expect(await changeLinks(fx.deps, fx.actor, null, x.id, { apps: [], company: false })).toMatchObject({
      ok: false,
      code: "link_one",
    });
  });

  it("a scoped member cannot change, pause or disconnect an account of the company", async () => {
    const { threads, page } = await seed();
    const scope = ["gridora"];
    const refused = { ok: false, status: 403, code: "company_account" };
    expect(
      await changeLinks(fx.deps, fx.actor, scope, threads.id, { apps: ["gridora"], company: false }),
    ).toMatchObject(refused);
    expect(await pauseQueue(fx.deps, fx.actor, scope, threads.id)).toMatchObject(refused);
    expect(await resumeQueue(fx.deps, fx.actor, scope, threads.id)).toMatchObject(refused);
    expect(await setAccountSlots(fx.deps, fx.actor, scope, threads.id, ["09:00"])).toMatchObject(refused);
    expect(await disconnectAccount(fx.deps, fx.actor, scope, threads.id)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await getAccountView(fx.deps, null, threads.id)).toMatchObject({
      company: true,
      apps: [],
      queuePaused: false,
      slots: null,
      status: "connected",
    });
    // One of another app is still not found, so nothing says that it exists.
    expect(await pauseQueue(fx.deps, fx.actor, scope, page.id)).toMatchObject({ ok: false, status: 404 });
    // Somebody who works on every app can.
    expect(await pauseQueue(fx.deps, fx.actor, null, threads.id)).toMatchObject({ ok: true });
  });

  it("an unknown app is refused, and an out-of-scope member cannot connect over someone else's account", async () => {
    const { x } = await seed();
    expect(
      await changeLinks(fx.deps, fx.actor, null, x.id, { apps: ["nope"], company: false }),
    ).toMatchObject({
      ok: false,
      code: "app_not_found",
    });
    const stackly = await fx.addSocialManager("stackly-manager@example.com", ["stackly"]);
    const result = await connect("x", stackly.session, ["stackly"], { apps: ["stackly"], company: false });
    expect(result).toMatchObject({ ok: false, code: "no_access" });
    // A scoped member may connect a new account for their own app.
    const own = await connect("youtube", stackly.session, ["stackly"], { apps: ["stackly"], company: false });
    expect(own.ok).toBe(true);
    // The one of Threads posts for the whole company: they see it and cannot change it.
    const seen = await listAccounts(fx.deps, ["stackly"]);
    expect(seen.map((a) => [a.network, a.manageable]).sort()).toEqual([
      ["linkedin", true],
      ["threads", false],
      ["youtube", true],
    ]);
  });
});
