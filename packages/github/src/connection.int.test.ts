import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, repoConnection } from "@studio/core/db/schema";
import { sendUninstall } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import {
  changeBranch,
  checkConnection,
  connectRepository,
  disconnectRepository,
  getConnection,
  listBranchNames,
  savingBlockedReason,
} from "./connection";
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

let fx: GithubFixture;
beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  fx.receiver.received.length = 0;
  fx.auth.mailer.sent.length = 0;
  await fx.deps.db.delete(repoConnection);
  await approveForTest(fx.deps);
});

const connect = () =>
  connectRepository(fx.deps, TEST_ACTOR, { installationId: "1001", repository: MOCK_REPO, branch: "main" });

const delivery = (event: string, payload: unknown, secret = TEST_WEBHOOK_SECRET) => {
  const rawBody = JSON.stringify(payload);
  return { event, rawBody, signature: signWebhookBody(secret, rawBody) };
};

describe("connect a repository", () => {
  it("lists the branches of a repository, and says so when the installation does not have it", async () => {
    expect(await listBranchNames(fx.deps, "1001", MOCK_REPO)).toEqual({ ok: true, branches: ["main"] });
    expect(await listBranchNames(fx.deps, "1001", "example-org/other")).toMatchObject({ ok: false });
    expect(await listBranchNames(fx.deps, "1001", "no-slash")).toMatchObject({ code: "bad_repository" });
  });

  it("stores repository, branch and the time of the last successful check, and logs it", async () => {
    const r = await connect();
    expect(r.ok).toBe(true);
    const c = await getConnection(fx.deps.db);
    expect(c).toMatchObject({
      owner: "example-org",
      repo: "example-store",
      branch: "main",
      status: "connected",
    });
    expect(c!.lastCheckedAt?.toISOString()).toBe(fx.auth.clock.now.toISOString());
    const log = await fx.deps.db.select().from(activityLog).where(eq(activityLog.action, "github.connected"));
    expect(log).toHaveLength(1);
    expect(log[0]!.targetLabel).toBe(MOCK_REPO);
  });

  it("refuses a repository the installation does not include, a missing branch and a bad installation id", async () => {
    const other = await connectRepository(fx.deps, TEST_ACTOR, {
      installationId: "1001",
      repository: "example-org/other",
      branch: "main",
    });
    expect(other).toMatchObject({ ok: false, code: "repo_not_in_installation" });
    const branch = await connectRepository(fx.deps, TEST_ACTOR, {
      installationId: "1001",
      repository: MOCK_REPO,
      branch: "nope",
    });
    expect(branch).toMatchObject({ ok: false, code: "branch_missing" });
    const bad = await connectRepository(fx.deps, TEST_ACTOR, {
      installationId: "12; drop",
      repository: MOCK_REPO,
      branch: "main",
    });
    expect(bad).toMatchObject({ ok: false, code: "bad_installation" });
    const unknown = await connectRepository(fx.deps, TEST_ACTOR, {
      installationId: "999",
      repository: MOCK_REPO,
      branch: "main",
    });
    expect(unknown).toMatchObject({ ok: false, code: "installation_not_approved" });
    expect(await getConnection(fx.deps.db)).toBeNull();
  });

  it("keeps one connection: reconnecting the same repository updates it", async () => {
    await connect();
    expect((await connect()).ok).toBe(true);
    expect(await fx.deps.db.select().from(repoConnection)).toHaveLength(1);
  });

  it("changes the branch only to one that exists, and disconnects on request", async () => {
    await connect();
    expect(await changeBranch(fx.deps, TEST_ACTOR, "ghost")).toMatchObject({
      ok: false,
      code: "branch_missing",
    });
    expect(await changeBranch(fx.deps, TEST_ACTOR, "main")).toMatchObject({ ok: true });
    expect(await disconnectRepository(fx.deps, TEST_ACTOR)).toEqual({ ok: true });
    expect(await getConnection(fx.deps.db)).toBeNull();
    expect(savingBlockedReason(null)).toMatch(/Connect one/);
  });

  it("checkConnection records the head and the time of the check", async () => {
    await connect();
    fx.auth.clock.advance(60_000);
    const c = await checkConnection(fx.deps);
    expect(c!.status).toBe("connected");
    expect(c!.lastHeadSha).toMatch(/^[0-9a-f]{40}$/);
    expect(c!.lastCheckedAt?.toISOString()).toBe(fx.auth.clock.now.toISOString());
  });
});

describe("App uninstalled on GitHub", () => {
  it("shows Disconnected, disables saving with that reason and emails the Owner", async () => {
    await connect();
    const sent = await sendUninstall({ url: fx.receiver.url, secret: TEST_WEBHOOK_SECRET });
    expect(sent?.status).toBe(200);
    const hook = fx.receiver.received[0]!;
    const outcome = await handleWebhook(fx.deps, {
      event: String(hook.headers["x-github-event"]),
      signature: String(hook.headers["x-hub-signature-256"]),
      rawBody: hook.body,
    });
    expect(outcome.status).toBe(200);
    const c = await getConnection(fx.deps.db);
    expect(c!.status).toBe("disconnected");
    expect(savingBlockedReason(c)).toMatch(/disconnected/i);
    const mails = fx.auth.mailer.to("owner@example.com");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toMatch(/disconnected/i);
    expect(mails[0]!.text).toContain(`${fx.deps.appUrl}/integrations`);
    const log = await fx.deps.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "github.connection_lost"));
    expect(log).toHaveLength(1);
  });

  it("does not email again for a repeated delivery", async () => {
    await connect();
    const payload = { action: "deleted", installation: { id: 1001 } };
    await handleWebhook(fx.deps, delivery("installation", payload));
    await handleWebhook(fx.deps, delivery("installation", payload));
    expect(fx.auth.mailer.to("owner@example.com")).toHaveLength(1);
  });

  it("notices on a check when the token can no longer be issued", async () => {
    await connect();
    await sendUninstall(null);
    const c = await checkConnection(fx.deps);
    expect(c!.status).toBe("disconnected");
    expect(fx.auth.mailer.to("owner@example.com")).toHaveLength(1);
  });
});

describe("webhook intake", () => {
  it("refuses a wrong or missing signature and reads nothing else", async () => {
    await connect();
    const payload = { action: "deleted", installation: { id: 1001 } };
    const bad = await handleWebhook(fx.deps, delivery("installation", payload, "some-other-secret"));
    expect(bad.status).toBe(401);
    const none = await handleWebhook(fx.deps, {
      event: "installation",
      signature: null,
      rawBody: JSON.stringify(payload),
    });
    expect(none.status).toBe(401);
    expect((await getConnection(fx.deps.db))!.status).toBe("connected");
  });

  it("asks for a refresh only for a push to the connected branch of the connected repository", async () => {
    await connect();
    const push = (ref: string, full = MOCK_REPO) =>
      handleWebhook(
        fx.deps,
        delivery("push", { ref, repository: { full_name: full }, installation: { id: 1001 } }),
      );
    expect(await push("refs/heads/main")).toMatchObject({ status: 200, refresh: true });
    expect(await push("refs/heads/other")).toMatchObject({ status: 200, refresh: false });
    expect(await push("refs/heads/main", "someone/else")).toMatchObject({ refresh: false });
  });
});
