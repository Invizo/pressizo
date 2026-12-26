import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, githubInstallations, repoConnection } from "@studio/core/db/schema";
import { addInstallation, changeInstallation } from "../../../tools/mock-servers/src/github/github";
import { addFault, clearFaults, listRequests, resetAll } from "../../../tools/mock-servers/src/state";
import { checkConnection, connectRepository, getConnection, listBranchNames } from "./connection";
import { githubApi } from "./deps";
import {
  approveInstallation,
  getInstallation,
  listAccountRepositories,
  listInstallations,
  removeInstallation,
} from "./installations";
import { verifyInstallState } from "./install-state";
import { completeUserCheck, installPageUrl, startUserCheck } from "./user-check";
import { handleWebhook } from "./webhook-handler";
import { signWebhookBody } from "./webhook";
import {
  approveForTest,
  createGithubFixture,
  MOCK_REPO,
  TEST_ACTOR,
  TEST_WEBHOOK_SECRET,
  type GithubFixture,
} from "./testing";

const SECRET = "test-only-auth-secret-not-for-real-use-000";
const PERSONAL = { id: 2002, login: "example-user", type: "User" as const, repositories: ["notes"] };

let fx: GithubFixture;
let member: string;
beforeAll(async () => {
  fx = await createGithubFixture();
  member = fx.auth.ownerId;
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  fx.auth.mailer.sent.length = 0;
  await fx.deps.db.delete(repoConnection);
  await fx.deps.db.delete(githubInstallations);
});

const actor = () => ({ ...TEST_ACTOR, memberId: member });

/** What the browser does: opens GitHub's sign-in address and brings the answer back to the Studio. */
async function signInOnGithub(address: string) {
  const res = await fetch(address, { redirect: "manual" });
  const back = new URL(res.headers.get("location")!);
  return {
    code: back.searchParams.get("code"),
    state: back.searchParams.get("state"),
    error: back.searchParams.get("error"),
  };
}

/** The whole return from an install: Setup URL number, GitHub sign-in, check. */
async function returnFromInstall(
  installationId: string | null,
  change: (address: URL) => void = () => {},
  mayApprove = false,
) {
  const started = startUserCheck(fx.deps, SECRET, member, installationId);
  if (!started) throw new Error("no address");
  const address = new URL(started);
  change(address);
  const answer = await signInOnGithub(address.toString());
  return completeUserCheck(fx.deps, SECRET, actor(), member, answer, { mayApprove });
}

const send = (event: string, payload: unknown) => {
  const rawBody = JSON.stringify(payload);
  return handleWebhook(fx.deps, {
    event,
    rawBody,
    signature: signWebhookBody(TEST_WEBHOOK_SECRET, rawBody),
  });
};
const connect = () =>
  connectRepository(fx.deps, actor(), { installationId: "1001", repository: MOCK_REPO, branch: "main" });
const logged = (action: string) =>
  fx.deps.db.select().from(activityLog).where(eq(activityLog.action, action));

describe("an installation nobody approved", () => {
  beforeEach(async () => {
    expect(await returnFromInstall("1001")).toMatchObject({ ok: true, added: ["example-org"] });
  });

  it("is stored as waiting, with its account's name and kind", async () => {
    expect(await listInstallations(fx.deps.db)).toMatchObject([
      {
        installationId: "1001",
        accountLogin: "example-org",
        accountType: "Organization",
        status: "pending",
        approvedAt: null,
      },
    ]);
  });

  it("gives no repositories, and GitHub is not even asked for them", async () => {
    const before = listRequests({ service: "github" }).length;
    expect(await listAccountRepositories(fx.deps, "1001")).toMatchObject({
      ok: false,
      status: 403,
      code: "installation_not_approved",
    });
    expect(listRequests({ service: "github" })).toHaveLength(before);
  });

  it("cannot be connected or read by a direct request, and no token is asked for", async () => {
    expect(await connect()).toMatchObject({ ok: false, status: 403, code: "installation_not_approved" });
    expect(await listBranchNames(fx.deps, "1001", MOCK_REPO)).toMatchObject({
      ok: false,
      status: 403,
      code: "installation_not_approved",
    });
    await expect(githubApi(fx.deps, "1001").listRepositories()).rejects.toMatchObject({ status: 403 });
    expect(await getConnection(fx.deps.db)).toBeNull();
    const paths = listRequests({ service: "github" }).map((r) => r.path);
    expect(paths.filter((p) => p.includes("access_tokens"))).toEqual([]);
  });

  it("has its correctly signed webhooks ignored", async () => {
    // Worst case: a connection row that points at it anyway.
    await fx.deps.db.insert(repoConnection).values({
      installationId: "1001",
      owner: "example-org",
      repo: "example-store",
      branch: "main",
    });
    const push = await send("push", {
      ref: "refs/heads/main",
      repository: { full_name: MOCK_REPO },
      installation: { id: 1001 },
    });
    expect(push).toEqual({
      status: 200,
      body: { ok: true, handled: "installation not approved" },
      refresh: false,
    });
    await send("installation", { action: "deleted", installation: { id: 1001 } });
    expect((await getConnection(fx.deps.db))!.status).toBe("connected");
    expect(await getInstallation(fx.deps.db, "1001")).not.toBeNull();
    expect(fx.auth.mailer.sent).toHaveLength(0);
  });

  it("works once an Owner approves it, and the approval is logged with the account", async () => {
    expect(await approveInstallation(fx.deps, actor(), "1001")).toMatchObject({ ok: true });
    expect(await getInstallation(fx.deps.db, "1001")).toMatchObject({
      status: "approved",
      approvedBy: member,
    });
    expect((await connect()).ok).toBe(true);
    const log = await logged("github.installation_approved");
    expect(log.at(-1)).toMatchObject({ targetLabel: "example-org", memberId: member });
  });

  it("is forgotten when an Owner declines it", async () => {
    expect(await removeInstallation(fx.deps, actor(), "1001")).toEqual({ ok: true });
    expect(await listInstallations(fx.deps.db)).toEqual([]);
    expect(await logged("github.installation_declined")).toHaveLength(1);
  });
});

describe("the installation number from the Setup URL is not trusted", () => {
  it("refuses one that the person signed in on GitHub cannot access", async () => {
    addInstallation({ id: 6666, login: "someone-else", userAccess: false });
    expect(await returnFromInstall("6666")).toEqual({ ok: false, problem: "no_access" });
    expect(await listInstallations(fx.deps.db)).toEqual([]);
  });

  it("refuses one that does not exist", async () => {
    expect(await returnFromInstall("999")).toEqual({ ok: false, problem: "no_access" });
  });

  it("refuses a number that was changed on the way, another member's return and a late one", async () => {
    addInstallation({ id: 6666, login: "someone-else", userAccess: true });
    const back = await signInOnGithub(startUserCheck(fx.deps, SECRET, member, "1001")!);
    const check = (state: string | null, who = member) =>
      completeUserCheck(fx.deps, SECRET, actor(), who, { ...back, state }, { mayApprove: true });
    expect(await check(back.state!.replace("1001", "6666"))).toEqual({ ok: false, problem: "state" });
    expect(await check(back.state, "11111111-1111-4111-8111-111111111111")).toEqual({
      ok: false,
      problem: "state",
    });
    expect(await check(null)).toEqual({ ok: false, problem: "state" });
    const start = fx.auth.clock.now;
    fx.auth.clock.advance(16 * 60_000);
    expect(await check(back.state)).toEqual({ ok: false, problem: "state" });
    fx.auth.clock.now = start;
    expect(await listInstallations(fx.deps.db)).toEqual([]);
  });

  it("refuses a state the Studio did not sign, even with a real code from GitHub", async () => {
    addInstallation({ id: 6666, login: "someone-else", userAccess: true });
    // PKCE left out on purpose: a forged link would not have the Studio's challenge, and GitHub accepts that.
    const address = new URL(startUserCheck(fx.deps, SECRET, member, "1001")!);
    address.searchParams.set("state", address.searchParams.get("state")!.replace(".1001.", ".6666."));
    address.searchParams.delete("code_challenge");
    address.searchParams.delete("code_challenge_method");
    const back = await signInOnGithub(address.toString());
    expect(back.code).toBeTruthy();
    expect(await completeUserCheck(fx.deps, SECRET, actor(), member, back, { mayApprove: true })).toEqual({
      ok: false,
      problem: "state",
    });
    expect(await listInstallations(fx.deps.db)).toEqual([]);
  });

  it("refuses a code that was made for another request (PKCE)", async () => {
    const first = await signInOnGithub(startUserCheck(fx.deps, SECRET, member, "1001")!);
    const second = await signInOnGithub(startUserCheck(fx.deps, SECRET, member, "1001")!);
    const mixed = { ...first, code: second.code };
    expect(
      await completeUserCheck(fx.deps, SECRET, actor(), member, mixed, { mayApprove: true }),
    ).toMatchObject({ ok: false });
  });

  it("says so when the person cancels on GitHub", async () => {
    const result = await returnFromInstall("1001", (a) => a.searchParams.set("mock_outcome", "denied"));
    expect(result).toEqual({ ok: false, problem: "denied" });
  });

  it("cannot run without the App's client id and secret", async () => {
    const deps = { ...fx.deps, config: { ...fx.deps.config, clientSecret: null } };
    expect(startUserCheck(deps, SECRET, member, "1001")).toBeNull();
  });

  it("gives the user token back to GitHub and keeps it nowhere", async () => {
    await returnFromInstall("1001");
    const revoked = listRequests({ service: "github" }).filter(
      (r) => r.method === "DELETE" && /\/applications\/[^/]+\/token$/.test(r.path),
    );
    expect(revoked).toHaveLength(1);
    const kept = JSON.stringify([
      await listInstallations(fx.deps.db),
      await logged("github.installation_added"),
    ]);
    expect(kept).not.toContain("ghu_");
  });

  it("finds installations made before, without a number, but only the ones this person can access", async () => {
    addInstallation(PERSONAL);
    addInstallation({ id: 6666, login: "someone-else", userAccess: false });
    // Also for an Owner: they did not choose each of these accounts.
    expect(await returnFromInstall(null, undefined, true)).toEqual({
      ok: true,
      added: ["example-org", "example-user"],
      approved: [],
    });
    expect((await listInstallations(fx.deps.db)).map((i) => i.status)).toEqual(["pending", "pending"]);
  });

  it("says there is nothing new when it knows every account the person can access", async () => {
    await returnFromInstall(null);
    expect(await returnFromInstall(null)).toEqual({ ok: false, problem: "none" });
    expect(await listInstallations(fx.deps.db)).toHaveLength(1);
  });

  it("sends the person to GitHub's page for choosing an account, with a state only they can return with", () => {
    const url = new URL(installPageUrl(fx.deps, SECRET, member));
    expect(url.pathname).toMatch(/\/apps\/[^/]+\/installations\/new$/);
    const state = url.searchParams.get("state");
    expect(verifyInstallState(SECRET, member, state, fx.auth.clock.now)).toBe(true);
    expect(verifyInstallState(SECRET, "someone-else", state, fx.auth.clock.now)).toBe(false);
  });

  it("does not take an approval away when an approved account comes back from GitHub", async () => {
    await approveForTest(fx.deps);
    expect(await returnFromInstall("1001")).toEqual({ ok: true, added: [], approved: [] });
    expect((await getInstallation(fx.deps.db, "1001"))!.status).toBe("approved");
  });
});

describe("approving", () => {
  it("asks GitHub again and refuses an installation that is gone", async () => {
    await returnFromInstall("1001");
    await changeInstallation("deleted", null);
    expect(await approveInstallation(fx.deps, actor(), "1001")).toMatchObject({
      ok: false,
      code: "installation_unknown",
    });
    expect(await listInstallations(fx.deps.db)).toEqual([]);
  });

  it("refuses when the account's name is not the one the Owner saw", async () => {
    await returnFromInstall("1001");
    await fx.deps.db.update(githubInstallations).set({ accountLogin: "old-name" });
    expect(await approveInstallation(fx.deps, actor(), "1001")).toMatchObject({
      ok: false,
      code: "account_changed",
    });
    expect(await getInstallation(fx.deps.db, "1001")).toMatchObject({
      status: "pending",
      accountLogin: "example-org",
    });
  });

  it("refuses one the Studio has never verified", async () => {
    expect(await approveInstallation(fx.deps, actor(), "1001")).toMatchObject({ ok: false, status: 404 });
    expect(await listInstallations(fx.deps.db)).toEqual([]);
  });
});

describe("several approved accounts", () => {
  beforeEach(async () => {
    addInstallation(PERSONAL);
    addInstallation({ id: 3003, login: "not-approved", repositories: ["secret-plans"] });
    await returnFromInstall(null);
    await approveInstallation(fx.deps, actor(), "1001");
    await approveInstallation(fx.deps, actor(), "2002");
  });

  const names = async (installationId: string) => {
    const result = await listAccountRepositories(fx.deps, installationId);
    return result.ok ? result.repositories.map((r) => r.fullName) : result.code;
  };

  it("lists each account's own repositories and refuses the unapproved account", async () => {
    expect(await names("1001")).toEqual(["example-org/example-store"]);
    expect(await names("2002")).toEqual(["example-user/notes"]);
    expect(await names("3003")).toBe("installation_not_approved");
  });

  it("lists every repository of an account that has many, the last changed first", async () => {
    const many = Array.from({ length: 250 }, (_, i) => `project-${String(i).padStart(3, "0")}`);
    addInstallation({ ...PERSONAL, repositories: many });
    const listed = await names("2002");
    expect(listed).toHaveLength(250);
    expect(new Set(listed)).toEqual(new Set(many.map((name) => `example-user/${name}`)));
    expect(listed[0]).toBe("example-user/project-249");
  });

  it("says that GitHub did not answer, for this account only", async () => {
    addFault({ service: "github", status: 500, times: 10, pathIncludes: "/installation/repositories" });
    expect(await names("2002")).toBe("github_failed");
    clearFaults({ service: "github" });
    expect(await names("1001")).toEqual(["example-org/example-store"]);
  });

  it("connects a repository of a personal account, only through that account's installation", async () => {
    const wrong = await connectRepository(fx.deps, actor(), {
      installationId: "1001",
      repository: "example-user/notes",
      branch: "main",
    });
    expect(wrong).toMatchObject({ ok: false, code: "repo_not_in_installation" });
    const right = await connectRepository(fx.deps, actor(), {
      installationId: "2002",
      repository: "example-user/notes",
      branch: "main",
    });
    expect(right).toMatchObject({ ok: true, connection: { installationId: "2002", owner: "example-user" } });
  });

  it("does not let one account's events touch the other account's connection", async () => {
    await connect();
    await send("installation", { action: "deleted", installation: { id: 2002 } });
    expect((await getConnection(fx.deps.db))!.status).toBe("connected");
    expect((await listInstallations(fx.deps.db)).map((i) => i.installationId)).toEqual(["1001", "3003"]);
    const push = await send("push", {
      ref: "refs/heads/main",
      repository: { full_name: MOCK_REPO },
      installation: { id: 3003 },
    });
    expect(push).toMatchObject({ refresh: false });
  });

  it("keeps the other accounts when GitHub fails for one of them", async () => {
    await changeInstallation("suspend", null, 2002);
    expect(await names("2002")).toBe("installation_suspended");
    expect(await names("1001")).toEqual(["example-org/example-store"]);
    expect((await getInstallation(fx.deps.db, "2002"))!.suspendedAt).not.toBeNull();
  });

  it("does not remove an account while its repository is connected", async () => {
    await connect();
    expect(await removeInstallation(fx.deps, actor(), "1001")).toMatchObject({
      ok: false,
      status: 409,
      code: "installation_in_use",
    });
    expect(await removeInstallation(fx.deps, actor(), "2002")).toEqual({ ok: true });
    expect(await logged("github.installation_removed")).toHaveLength(1);
  });
});

describe("uninstall and suspend", () => {
  beforeEach(async () => {
    await approveForTest(fx.deps);
    await connect();
  });
  const event = async (action: "deleted" | "suspend" | "unsuspend") => {
    await changeInstallation(action, null);
    const suspended_at = action === "suspend" ? "2026-12-23T10:00:00Z" : null;
    return send("installation", { action, installation: { id: 1001, suspended_at } });
  };

  it("uninstall: disconnects, emails the Owner and forgets the approval", async () => {
    await event("deleted");
    expect((await getConnection(fx.deps.db))!.status).toBe("disconnected");
    expect(await listInstallations(fx.deps.db)).toEqual([]);
    expect(fx.auth.mailer.to("owner@example.com")).toHaveLength(1);
    // The same number needs a new approval: it is not remembered.
    expect(await connect()).toMatchObject({ ok: false, code: "installation_not_approved" });
  });

  it("suspend: disconnects with that reason, stops reads and keeps the approval", async () => {
    await event("suspend");
    const c = await getConnection(fx.deps.db);
    expect(c!.status).toBe("disconnected");
    expect(c!.lastError).toMatch(/suspended/i);
    expect(fx.auth.mailer.to("owner@example.com")[0]!.text).toMatch(/suspended/i);
    expect(await getInstallation(fx.deps.db, "1001")).toMatchObject({ status: "approved" });
    expect(await listAccountRepositories(fx.deps, "1001")).toMatchObject({ code: "installation_suspended" });
    expect(await connect()).toMatchObject({ ok: false, code: "installation_suspended" });
  });

  it("unsuspend: connects the same repository again and asks for a refresh", async () => {
    await event("suspend");
    expect(await event("unsuspend")).toMatchObject({ status: 200, refresh: true });
    expect(await getConnection(fx.deps.db)).toMatchObject({ status: "connected", lastError: null });
    expect((await getInstallation(fx.deps.db, "1001"))!.suspendedAt).toBeNull();
    expect(await logged("github.connection_restored")).toHaveLength(1);
  });

  it("notices both on a check, for a Studio that GitHub cannot send events to", async () => {
    await changeInstallation("suspend", null);
    const suspended = await checkConnection(fx.deps);
    expect(suspended).toMatchObject({ status: "disconnected" });
    expect(suspended!.lastError).toMatch(/suspended/i);
    await changeInstallation("unsuspend", null);
    expect(await checkConnection(fx.deps)).toMatchObject({ status: "connected" });
    await changeInstallation("deleted", null);
    expect(await checkConnection(fx.deps)).toMatchObject({ status: "disconnected" });
    expect(await listInstallations(fx.deps.db)).toEqual([]);
  });

  it("an unapproved account's suspend and unsuspend change nothing", async () => {
    addInstallation({ id: 3003, login: "not-approved" });
    await returnFromInstall("3003");
    await send("installation", {
      action: "suspend",
      installation: { id: 3003, suspended_at: "2026-12-23T10:00:00Z" },
    });
    expect((await getInstallation(fx.deps.db, "3003"))!.suspendedAt).toBeNull();
    expect((await getConnection(fx.deps.db))!.status).toBe("connected");
  });
});
