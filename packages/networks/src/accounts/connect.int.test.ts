import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, oauthStates, pendingConnections, socialAccounts } from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { listAccounts } from "./accounts";
import { confirmPending, connectBluesky, getPending, handleCallback, startConnect } from "./connect";
import { provider, providerContext } from "./context";
import { getAccountCredentials, refreshAccount } from "./keepalive";
import { ACCOUNT_MESSAGES } from "./messages";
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
  await fx.auth.db.delete(oauthStates);
  await fx.auth.db.delete(pendingConnections);
});

/** The same Studio with a LinkedIn app of the given kind. */
const withLinkedIn = (kind: "profile" | "pages") => ({
  ...fx.deps,
  settings: { ...fx.deps.settings, linkedin: { ...fx.deps.settings.linkedin, linkedinAccess: kind } },
});

/** Starts, signs in on the mock network and comes back through the callback. */
async function signIn(network: NetworkId, extra: Record<string, string> = {}, session = fx.ownerSession) {
  const start = await startConnect(fx.deps, network, session);
  if (!start.ok) throw new Error(start.message);
  const back = await fx.consent(start.url, extra);
  return { start, back, result: await handleCallback(fx.deps, network, back, { ...fx.actor, ...session }) };
}

async function connect(network: NetworkId, externalIds?: string[]) {
  const { result } = await signIn(network);
  if (result.kind !== "pending") throw new Error(`expected pending, got ${JSON.stringify(result)}`);
  const pending = (await getPending(fx.deps, result.id, fx.ownerSession))!;
  const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
    id: result.id,
    externalIds: externalIds ?? pending.targets.map((t) => t.externalId),
    apps: ["gridora"],
    company: false,
  });
  if (!done.ok) throw new Error(done.message);
  return { pending, accounts: done.accounts };
}

describe("OAuth connect for every network, against the mock", () => {
  it("X: PKCE, one profile target, connected with name and handle", async () => {
    const start = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    const url = new URL(start.url);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("redirect_uri")).toBe("https://studio.example.com/api/accounts/callback/x");
    expect(url.searchParams.get("scope")).toContain("tweet.write");
    const { accounts } = await connect("x");
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      network: "x",
      name: "Studio Mock",
      handle: "@studio_mock",
      status: "connected",
    });
  });

  it("LinkedIn app for company pages: profile and page are offered; choosing the page connects it", async () => {
    const start = await startConnect(fx.deps, "linkedin", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    // Exactly what the Community Management API grants: it has no `openid`, and no read-only admin permission.
    expect(new URL(start.url).searchParams.get("scope")!.split(" ").sort()).toEqual([
      "r_basicprofile",
      "r_organization_social",
      "rw_organization_admin",
      "w_member_social",
      "w_organization_social",
    ]);
    const { pending, accounts } = await connect("linkedin", ["urn:li:organization:5000001"]);
    expect(pending.targets.map((t) => [t.kind, t.name])).toEqual([
      ["profile", "Studio Mock"],
      ["company_page", "Mock Company Page"],
    ]);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      name: "Mock Company Page",
      kind: "company_page",
      status: "connected",
    });
  });

  it("LinkedIn app for a profile: asks for nothing about company pages and offers only the profile", async () => {
    const deps = withLinkedIn("profile");
    const start = await startConnect(deps, "linkedin", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    expect(new URL(start.url).searchParams.get("scope")).toBe("openid profile w_member_social");
    const result = await handleCallback(deps, "linkedin", await fx.consent(start.url), fx.ownerSession);
    if (result.kind !== "pending") throw new Error(JSON.stringify(result));
    const pending = (await getPending(deps, result.id, fx.ownerSession))!;
    expect(pending.targets.map((t) => [t.kind, t.name])).toEqual([["profile", "Studio Mock"]]);
  });

  it("LinkedIn: an account keeps working after the app's kind is changed in the setup", async () => {
    const { accounts } = await connect("linkedin", ["urn:li:person:mockperson01"]);
    // Its token came from a pages app, which cannot answer the sign-in product's address.
    const later = withLinkedIn("profile");
    const { credentials } = await getAccountCredentials(later, accounts[0]!.id);
    await expect(provider("linkedin").check(providerContext(later, "linkedin"), credentials)).resolves.toBe(
      undefined,
    );
    expect(await refreshAccount(later, accounts[0]!.id, { force: true })).toBe("refreshed");
    const after = await getAccountCredentials(later, accounts[0]!.id);
    await expect(
      provider("linkedin").check(providerContext(later, "linkedin"), after.credentials),
    ).resolves.toBe(undefined);
  });

  it("says what to do when the network refuses the permissions the app does not have", async () => {
    const start = await startConnect(fx.deps, "linkedin", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    const state = new URL(start.url).searchParams.get("state")!;
    const back = new URLSearchParams({ state, error: "unauthorized_scope_error" });
    const result = await handleCallback(fx.deps, "linkedin", back, fx.ownerSession);
    expect(result).toEqual({ kind: "error", message: ACCOUNT_MESSAGES.permissionsRefused("LinkedIn") });
    expect(await fx.auth.db.select().from(socialAccounts)).toHaveLength(0);
  });

  it("Facebook offers Pages, Instagram offers the linked Instagram account", async () => {
    const fb = await connect("facebook");
    expect(fb.accounts[0]).toMatchObject({ network: "facebook", kind: "page", name: "Mock Page" });
    const ig = await connect("instagram");
    expect(ig.accounts[0]).toMatchObject({ network: "instagram", kind: "instagram", handle: "@mock_ig" });
  });

  it("Threads and YouTube connect with their own sign-in", async () => {
    expect((await connect("threads")).accounts[0]).toMatchObject({
      network: "threads",
      handle: "@studio_mock",
    });
    expect((await connect("youtube")).accounts[0]).toMatchObject({
      network: "youtube",
      kind: "channel",
      name: "Studio Mock Channel",
    });
  });

  it("Bluesky: app password form connects; a wrong password is refused and stores nothing", async () => {
    const refused = await connectBluesky(fx.deps, fx.ownerSession, {
      handle: "studio-mock.bsky.social",
      appPassword: "wrong-password",
    });
    expect(refused).toMatchObject({ ok: false, code: "bluesky_refused" });
    expect(await fx.auth.db.select().from(pendingConnections)).toHaveLength(0);
    const ok = await connectBluesky(fx.deps, fx.ownerSession, {
      handle: "@studio-mock.bsky.social",
      appPassword: "abcd-efgh-ijkl-mnop",
    });
    if (!ok.ok) throw new Error(ok.message);
    const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: ok.id,
      externalIds: ["did:plc:mockuser000000000000001"],
      apps: [],
      company: true,
    });
    if (!done.ok) throw new Error(done.message);
    expect(done.accounts[0]).toMatchObject({
      network: "bluesky",
      handle: "@studio-mock.bsky.social",
      company: true,
    });
  });
});

describe("consent cancelled", () => {
  it.each(["x", "linkedin", "facebook", "instagram", "threads", "youtube"] as const)(
    "%s: Cancel returns 'cancelled' and stores nothing",
    async (network) => {
      const { result } = await signIn(network, { mock_outcome: "denied" });
      expect(result).toEqual({ kind: "cancelled" });
      expect(await fx.auth.db.select().from(socialAccounts)).toHaveLength(0);
      expect(await fx.auth.db.select().from(pendingConnections)).toHaveLength(0);
      expect(await fx.auth.db.select().from(oauthStates)).toHaveLength(0);
      const [entry] = await fx.auth.db
        .select()
        .from(activityLog)
        .where(eq(activityLog.action, "account.connect_cancelled"))
        .orderBy(desc(activityLog.id))
        .limit(1);
      expect(entry).toMatchObject({
        memberId: fx.actor.memberId,
        actorName: fx.actor.name,
        actorEmail: fx.actor.email,
        details: { network },
      });
    },
  );
});

describe("state is bound to the session", () => {
  it("rejects a state started in another session, another network, a replay and an expired one", async () => {
    const other = await fx.addSocialManager("other@example.com", null);
    const start = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    const back = await fx.consent(start.url);
    // Another member (and another session) cannot finish it, and trying burns the state.
    expect(await handleCallback(fx.deps, "x", back, other.session)).toEqual({ kind: "invalid" });
    expect(await handleCallback(fx.deps, "x", back, fx.ownerSession)).toEqual({ kind: "invalid" });

    // Same member, a different session of theirs.
    const second = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!second.ok) throw new Error(second.message);
    const back2 = await fx.consent(second.url);
    const otherBrowser = { memberId: fx.ownerSession.memberId, sessionId: other.session.sessionId };
    expect(await handleCallback(fx.deps, "x", back2, otherBrowser)).toEqual({ kind: "invalid" });

    // Right session, wrong network in the path.
    const third = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!third.ok) throw new Error(third.message);
    const back3 = await fx.consent(third.url);
    expect(await handleCallback(fx.deps, "threads", back3, fx.ownerSession)).toEqual({ kind: "invalid" });

    // Replay of a used state.
    const fourth = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!fourth.ok) throw new Error(fourth.message);
    const back4 = await fx.consent(fourth.url);
    expect((await handleCallback(fx.deps, "x", back4, fx.ownerSession)).kind).toBe("pending");
    expect(await handleCallback(fx.deps, "x", back4, fx.ownerSession)).toEqual({ kind: "invalid" });

    // Expired.
    const fifth = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!fifth.ok) throw new Error(fifth.message);
    const back5 = await fx.consent(fifth.url);
    fx.auth.clock.advance(11 * 60_000);
    expect(await handleCallback(fx.deps, "x", back5, fx.ownerSession)).toEqual({ kind: "invalid" });
    fx.auth.clock.advance(-11 * 60_000);
  });

  it("refuses a callback with no state, and a code the network rejects stores nothing", async () => {
    expect(await handleCallback(fx.deps, "x", new URLSearchParams({ code: "abc" }), fx.ownerSession)).toEqual(
      {
        kind: "invalid",
      },
    );
    const start = await startConnect(fx.deps, "x", fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    const state = new URL(start.url).searchParams.get("state")!;
    const result = await handleCallback(
      fx.deps,
      "x",
      new URLSearchParams({ state, code: "not-a-real-code" }),
      fx.ownerSession,
    );
    expect(result.kind).toBe("error");
    expect(await fx.auth.db.select().from(socialAccounts)).toHaveLength(0);
  });

  it("the pending selection belongs to the session that made it", async () => {
    const { result } = await signIn("x");
    if (result.kind !== "pending") throw new Error("expected pending");
    const other = await fx.addSocialManager("other2@example.com", null);
    expect(await getPending(fx.deps, result.id, other.session)).toBeNull();
    const refused = await confirmPending(fx.deps, fx.actor, null, other.session, {
      id: result.id,
      externalIds: ["1000000001"],
      apps: ["gridora"],
      company: false,
    });
    expect(refused).toMatchObject({ ok: false, code: "pending_gone" });
  });
});

describe("choices and permissions", () => {
  it("needs a target and at least one link, and logs the connection", async () => {
    const { result } = await signIn("x");
    if (result.kind !== "pending") throw new Error("expected pending");
    const base = { id: result.id, apps: ["gridora"], company: false };
    expect(
      await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, { ...base, externalIds: [] }),
    ).toMatchObject({
      code: "choose_one",
    });
    expect(
      await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
        ...base,
        externalIds: ["1000000001"],
        apps: [],
      }),
    ).toMatchObject({ code: "link_one" });
    const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      ...base,
      externalIds: ["1000000001"],
    });
    expect(done.ok).toBe(true);
    const log = await fx.auth.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "account.connected"));
    expect(log.at(-1)).toMatchObject({ targetLabel: "Studio Mock", targetType: "social_account" });
    expect(JSON.stringify(log)).not.toMatch(/mock_x_/);
  });

  it("accounts found in one sign-in can each get their own apps", async () => {
    const { result } = await signIn("linkedin");
    if (result.kind !== "pending") throw new Error("expected pending");
    const { targets } = (await getPending(fx.deps, result.id, fx.ownerSession))!;
    expect(targets.length).toBeGreaterThan(1);
    const [first, second] = targets;
    const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: result.id,
      accounts: [
        { externalId: first!.externalId, apps: ["gridora"], company: false },
        { externalId: second!.externalId, apps: ["stackly"], company: true },
      ],
    });
    expect(done.ok).toBe(true);
    const saved = await listAccounts(fx.deps, null);
    expect(saved.find((a) => a.name === first!.name && a.kind === first!.kind)).toMatchObject({
      apps: ["gridora"],
      company: false,
    });
    expect(saved.find((a) => a.name === second!.name && a.kind === second!.kind)).toMatchObject({
      apps: ["stackly"],
      company: true,
    });
  });

  it("saves none of the chosen accounts when one of them has no app or an app that does not exist", async () => {
    const { result } = await signIn("linkedin");
    if (result.kind !== "pending") throw new Error("expected pending");
    const [first, second] = (await getPending(fx.deps, result.id, fx.ownerSession))!.targets;
    for (const [apps, code] of [
      [[], "link_one"],
      [["nope"], "app_not_found"],
    ] as const) {
      const refused = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
        id: result.id,
        accounts: [
          { externalId: first!.externalId, apps: ["gridora"], company: false },
          { externalId: second!.externalId, apps: [...apps], company: false },
        ],
      });
      expect(refused).toMatchObject({ ok: false, code });
      expect(await listAccounts(fx.deps, null)).toEqual([]);
    }
  });

  it("a network with no settings cannot be started and points to the Set up form", async () => {
    const bare = await createAccountsFixture({ configured: false });
    try {
      const refused = await startConnect(bare.deps, "x", bare.ownerSession);
      expect(refused).toMatchObject({ ok: false, code: "not_configured" });
      const message = (refused as { message: string }).message;
      expect(message).toContain("Set up X");
      expect(message).not.toMatch(/X_CLIENT|environment/);
      expect(bare.deps.settings.x.missing).toEqual(["X_CLIENT_ID", "X_CLIENT_SECRET"]);
      expect(bare.deps.settings.bluesky.missing).toEqual([]);
    } finally {
      await bare.close();
    }
  });

  it("reconnecting the same account updates it instead of adding a second", async () => {
    await connect("x");
    await connect("x");
    expect(await listAccounts(fx.deps, null)).toHaveLength(1);
  });
});
