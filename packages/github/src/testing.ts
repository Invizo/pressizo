import { generateKeyPairSync } from "node:crypto";
import type { SiteProfile } from "@studio/core/site/profile";
import { storeSiteProfile } from "@studio/core/site/store";
import { REGISTRY_SITE } from "@studio/core/testing/site";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { githubInstallations } from "@studio/core/db/schema";
import { addInstallation } from "../../../tools/mock-servers/src/github/github";
import { BLOG_REPO, GUIDES_REPO, OWNER, REPO } from "../../../tools/mock-servers/src/github/seed";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { startMockServer, startReceiver } from "../../../tools/mock-servers/src/testing";
import type { GithubConfig } from "./config";
import { connectRepository } from "./connection";
import type { GithubDeps } from "./deps";

export const TEST_WEBHOOK_SECRET = "test-only-webhook-secret";

export type GithubFixture = {
  auth: AuthFixture;
  deps: GithubDeps;
  mockUrl: string;
  receiver: Awaited<ReturnType<typeof startReceiver>>;
  close: () => Promise<void>;
};

/** The mock's own installation, as if an Owner had approved it. */
export async function approveForTest(deps: Pick<GithubDeps, "db">): Promise<void> {
  const values = { accountLogin: "example-org", accountType: "Organization", status: "approved" as const };
  await deps.db
    .insert(githubInstallations)
    .values({ installationId: "1001", ...values })
    .onConflictDoUpdate({
      target: githubInstallations.installationId,
      set: { ...values, suspendedAt: null },
    });
}

/**
 * A migrated database with the mock's installation approved, the in-process mock GitHub and a freshly generated App key
 * (never stored anywhere).
 */
export async function createGithubFixture(): Promise<GithubFixture> {
  const auth = await createAuthFixture();
  const mock = await startMockServer({ port: 0 });
  resetAll();
  const receiver = await startReceiver();
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const config: GithubConfig = {
    apiUrl: `${mock.url}/github`,
    webUrl: `${mock.url}/github-web`,
    appId: "12345",
    appSlug: "studio-app",
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    webhookSecret: TEST_WEBHOOK_SECRET,
    clientId: "test-only-client-id",
    clientSecret: "test-only-client-secret",
    tokenUrl: `${mock.url}/github-web/login/oauth/access_token`,
  };
  const deps: GithubDeps = {
    db: auth.db,
    config,
    mailer: auth.mailer,
    appUrl: auth.deps.appUrl,
    now: () => auth.clock.now,
  };
  await approveForTest(deps);
  return {
    auth,
    deps,
    mockUrl: mock.url,
    receiver,
    async close() {
      await receiver.close();
      await mock.close();
      await auth.close();
    },
  };
}

export const TEST_ACTOR = { memberId: null, email: "owner@example.com", name: "Owner" };
export const MOCK_REPO = "example-org/example-store";

/** Sets the site up and connects the mock's repository that holds it. Call it after `resetAll`. */
export async function connectSite(
  deps: GithubDeps,
  repository: typeof REPO | typeof BLOG_REPO | typeof GUIDES_REPO,
  site: SiteProfile | null,
): Promise<void> {
  if (site) await storeSiteProfile(deps.db, site, null);
  addInstallation({ id: 1001, login: OWNER, repositories: [REPO, BLOG_REPO, GUIDES_REPO] });
  const result = await connectRepository(deps, TEST_ACTOR, {
    installationId: "1001",
    repository: `${OWNER}/${repository}`,
    branch: "main",
  });
  if (!result.ok) throw new Error(result.message);
}
export { BLOG_REPO, GUIDES_REPO, REGISTRY_SITE, REPO };
