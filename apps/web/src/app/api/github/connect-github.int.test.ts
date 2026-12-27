import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, githubInstallations } from "@studio/core/db/schema";
import { getSiteProfile } from "@studio/core/site/store";
import { SINGLE_SITE } from "@studio/core/testing/site";
import { addInstallation, changeInstallation } from "../../../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../../../tools/mock-servers/src/testing";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

type Handler = (request: Request) => Promise<Response>;
let fx: WebFixture;
let mock: Awaited<ReturnType<typeof startMockServer>>;
let owner: SignedIn;
let install: Handler;
let find: Handler;
let callback: Handler;
let repositories: Handler;
/** The log is append-only, so each test looks past the entries of the tests before it. */
let before: Set<unknown>;

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  fx = await createWebFixture({
    GITHUB_API_URL: `${mock.url}/github`,
    GITHUB_WEB_URL: `${mock.url}/github-web`,
    GITHUB_APP_ID: "12345",
    GITHUB_APP_SLUG: "studio-app",
    GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    GITHUB_WEBHOOK_SECRET: "test-only-webhook-secret",
    GITHUB_APP_CLIENT_ID: "test-only-client-id",
    GITHUB_APP_CLIENT_SECRET: "test-only-client-secret",
  });
  owner = await fx.signIn("owner");
  ({ GET: install } = await import("./install/route"));
  ({ GET: find } = await import("./find/route"));
  ({ GET: callback } = await import("./callback/route"));
  ({ GET: repositories } = await import("./repositories/route"));
});
afterAll(async () => {
  await fx.close();
  await mock.close();
});
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(githubInstallations);
  before = new Set((await fx.auth.db.select().from(activityLog)).map((row) => row.id));
});

const goesTo = (res: Response) => new URL(res.headers.get("location")!);
const outcome = (res: Response) => goesTo(res).searchParams.get("github");
const rows = () => fx.auth.db.select().from(githubInstallations);
const logged = async (action: string) =>
  (await fx.auth.db.select().from(activityLog)).filter(
    (row) => row.action === `github.installation_${action}` && !before.has(row.id),
  );

/** What the browser does on GitHub: follows one address and brings the answer back to the Studio. */
async function throughGithub(from: Response, who: SignedIn, change: (back: URL) => void = () => {}) {
  const back = goesTo(await fetch(goesTo(from), { redirect: "manual" }));
  change(back);
  return callback(fx.request(back.pathname + back.search, who));
}
const chooseOnGithub = async (who: SignedIn, change?: (back: URL) => void) => {
  const signIn = await throughGithub(await install(fx.request("/api/github/install", who)), who, change);
  return signIn.headers.get("location")?.includes("/login/oauth/") ? throughGithub(signIn, who) : signIn;
};

describe("Connect with GitHub once the App exists", () => {
  it("opens GitHub's page for choosing the account, with nothing in between", async () => {
    const to = goesTo(await install(fx.request("/api/github/install", owner)));
    expect(to.pathname).toBe("/github-web/apps/studio-app/installations/new");
    expect(to.searchParams.get("state")).toContain(owner.memberId);
  });

  it("finds accounts that already have the App through GitHub's sign-in, behind its own link", async () => {
    const to = goesTo(await find(fx.request("/api/github/find", owner)));
    expect(to.pathname).toBe("/github-web/login/oauth/authorize");
  });

  it("needs a member who may connect GitHub", async () => {
    const writer = await fx.signIn("writer");
    for (const handler of [install, find, repositories]) {
      expect((await handler(fx.request("/api/github/x", null))).status).toBe(401);
      expect((await handler(fx.request("/api/github/x", writer))).status).toBe(403);
    }
  });
});

describe("an account chosen on GitHub", () => {
  it("is approved at once when an Owner chose it, and the log says who approved it", async () => {
    expect(outcome(await chooseOnGithub(owner))).toBe("approved");
    expect(await rows()).toMatchObject([
      { accountLogin: "example-org", status: "approved", approvedBy: owner.memberId },
    ]);
    expect((await rows())[0]!.approvedAt).not.toBeNull();
    expect(await logged("approved")).toMatchObject([
      { targetLabel: "example-org", memberId: owner.memberId },
    ]);
  });

  it("approves a waiting account when an Owner chooses it on GitHub", async () => {
    await throughGithub(await find(fx.request("/api/github/find", owner)), owner);
    expect(await rows()).toMatchObject([{ status: "pending" }]);
    expect(outcome(await chooseOnGithub(owner))).toBe("approved");
    expect(await rows()).toMatchObject([{ status: "approved", approvedBy: owner.memberId }]);
  });

  it("says so when the account was approved before, and changes nothing", async () => {
    await chooseOnGithub(owner);
    const [first] = await rows();
    expect(outcome(await chooseOnGithub(owner))).toBe("known");
    expect((await rows())[0]!.approvedAt).toEqual(first!.approvedAt);
    expect(await logged("approved")).toHaveLength(1);
  });

  it("waits for an Owner when an Admin chose it", async () => {
    const admin = await fx.signIn("admin");
    expect(outcome(await chooseOnGithub(admin))).toBe("added");
    expect(await rows()).toMatchObject([{ status: "pending", approvedBy: null }]);
    expect(await logged("approved")).toEqual([]);
  });

  it("waits when the Owner is previewing another role", async () => {
    const previewing = await fx.signIn("owner");
    await fx.preview(previewing, "admin");
    expect(outcome(await chooseOnGithub(previewing))).toBe("added");
    expect(await rows()).toMatchObject([{ status: "pending" }]);
    owner = await fx.signIn("owner");
  });

  it("waits while the App is suspended there", async () => {
    await changeInstallation("suspend", null);
    expect(outcome(await chooseOnGithub(owner))).toBe("added");
    expect(await rows()).toMatchObject([{ status: "pending" }]);
  });

  it("refuses a number typed over the one GitHub sent, when the account is someone else's", async () => {
    addInstallation({ id: 6666, login: "someone-else", userAccess: false });
    const back = await chooseOnGithub(owner, (url) => url.searchParams.set("installation_id", "6666"));
    expect(outcome(back)).toBe("no_access");
    expect(await rows()).toEqual([]);
  });

  it("refuses a missing, foreign or changed state", async () => {
    const admin = await fx.signIn("admin");
    const foreign = goesTo(await install(fx.request("/api/github/install", admin))).searchParams.get(
      "state",
    )!;
    for (const state of ["", foreign, `${foreign}x`]) {
      const query = new URLSearchParams({ installation_id: "1001", setup_action: "install", state });
      expect(outcome(await callback(fx.request(`/api/github/callback?${query}`, owner)))).toBe("state");
    }
    expect(await rows()).toEqual([]);
  });
});

describe("accounts that were found, not chosen", () => {
  it("all wait for approval, also when an Owner looked for them", async () => {
    addInstallation({ id: 2002, login: "example-user", type: "User" });
    addInstallation({ id: 3003, login: "third-org" });
    const back = await throughGithub(await find(fx.request("/api/github/find", owner)), owner);
    expect(outcome(back)).toBe("added");
    expect((await rows()).map((r) => r.status)).toEqual(["pending", "pending", "pending"]);
  });

  it("says that there is no other one and stays in the Studio", async () => {
    await chooseOnGithub(owner);
    const back = await throughGithub(await find(fx.request("/api/github/find", owner)), owner);
    expect(goesTo(back).pathname).toBe("/integrations");
    expect(outcome(back)).toBe("none");
  });
});

describe("the repositories of one account", () => {
  const list = async (installation: string) => {
    const res = await repositories(
      fx.request(`/api/github/repositories?installation=${installation}`, owner),
    );
    return { status: res.status, body: (await res.json()) as Record<string, never> };
  };

  it("are refused until the account is approved", async () => {
    await throughGithub(await find(fx.request("/api/github/find", owner)), owner);
    expect(await list("1001")).toMatchObject({ status: 403, body: { error: "installation_not_approved" } });
    expect(await list("nonsense")).toMatchObject({ status: 400 });
  });

  it("come with their default branch, whether they are private and the last push", async () => {
    await chooseOnGithub(owner);
    expect(await list("1001")).toEqual({
      status: 200,
      body: {
        account: "example-org",
        repositories: [
          {
            fullName: "example-org/example-store",
            name: "example-store",
            defaultBranch: "main",
            private: true,
            pushedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
          },
        ],
      },
    });
  });
});

describe("the setup of the site", () => {
  const post = (who: SignedIn | null, body: unknown) =>
    fx.request("/api/github/site", who, { method: "POST", body: JSON.stringify(body) });

  it("is changed only by a member who may connect GitHub", async () => {
    const { POST } = await import("./site/route");
    const writer = await fx.signIn("writer");
    const stored = await getSiteProfile(fx.auth.db, "");
    expect((await POST(post(null, SINGLE_SITE))).status).toBe(401);
    expect((await POST(post(writer, SINGLE_SITE))).status).toBe(403);
    expect(stored).not.toEqual(SINGLE_SITE);
    expect(await getSiteProfile(fx.auth.db, "")).toEqual(stored);
  });

  it("answers an Owner with the fields that cannot work", async () => {
    const { POST } = await import("./site/route");
    const res = await POST(post(owner, { ...SINGLE_SITE, siteUrl: "blog", imageUrl: "images" }));
    expect(res.status).toBe(422);
    const { problems } = (await res.json()) as { problems: { field: string }[] };
    expect(problems.map((p) => p.field)).toEqual(["siteUrl", "imageUrl"]);
  });
});
