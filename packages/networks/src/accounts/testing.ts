import { randomBytes } from "node:crypto";
import { createSession } from "@studio/core/auth/sessions";
import { createSecretBox } from "@studio/core/crypto/secrets";
import { apps, members, roles } from "@studio/core/db/schema";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { eq } from "drizzle-orm";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { networkSettings } from "./config";
import type { Session } from "./connect";
import type { AccountActor, AccountDeps } from "./types";

export type AccountsFixture = {
  auth: AuthFixture;
  deps: AccountDeps;
  /** The environment-style settings the fixture was built from (client values absent when `configured` is false). */
  cfg: Parameters<typeof networkSettings>[0];
  mockUrl: string;
  /** The encryption key of `deps.box`, so a child process in a test can open the same credentials. */
  secretKeyHex: string;
  /** Every request the code under test made, to look for secrets in what was logged. */
  logs: string[];
  actor: AccountActor;
  ownerSession: Session;
  /** A member with the Social manager role, scoped to the given app slugs (null for all apps). */
  addSocialManager: (
    email: string,
    scope: string[] | null,
  ) => Promise<{ memberId: string; session: Session }>;
  /** Follows a network's authorize URL on the mock and returns the redirect it sends back (code and state, or an error). */
  consent: (authorizeUrl: string, extra?: Record<string, string>) => Promise<URLSearchParams>;
  /** Decrypted values, for tests that need to talk to the mock directly. */
  close: () => Promise<void>;
};

export { CLIENT_SETTINGS } from "./testing-settings";
import { CLIENT_SETTINGS } from "./testing-settings";

/** A migrated database, the in-process mock networks, a fresh encryption key and the Owner's session. */
export async function createAccountsFixture(
  options: { configured?: boolean } = {},
): Promise<AccountsFixture> {
  const auth = await createAuthFixture();
  const mock = await startMockServer({ port: 0 });
  resetAll();
  const base = mock.url;
  const configured = options.configured ?? true;
  const cfg = {
    X_CLIENT_ID: configured ? CLIENT_SETTINGS.X_CLIENT_ID : undefined,
    X_CLIENT_SECRET: configured ? CLIENT_SETTINGS.X_CLIENT_SECRET : undefined,
    X_API_URL: `${base}/x`,
    X_AUTH_URL: `${base}/x-auth`,
    LINKEDIN_CLIENT_ID: configured ? CLIENT_SETTINGS.LINKEDIN_CLIENT_ID : undefined,
    LINKEDIN_CLIENT_SECRET: configured ? CLIENT_SETTINGS.LINKEDIN_CLIENT_SECRET : undefined,
    LINKEDIN_API_URL: `${base}/linkedin`,
    LINKEDIN_AUTH_URL: `${base}/linkedin-auth`,
    LINKEDIN_VERSION: "202611",
    LINKEDIN_ACCESS: "pages" as const,
    BLUESKY_SERVICE_URL: `${base}/bluesky`,
    BLUESKY_ENABLED: true,
    META_APP_ID: configured ? CLIENT_SETTINGS.META_APP_ID : undefined,
    META_APP_SECRET: configured ? CLIENT_SETTINGS.META_APP_SECRET : undefined,
    META_GRAPH_URL: `${base}/meta`,
    META_AUTH_URL: `${base}/meta-auth`,
    META_GRAPH_VERSION: "v27.0",
    THREADS_APP_ID: configured ? CLIENT_SETTINGS.THREADS_APP_ID : undefined,
    THREADS_APP_SECRET: configured ? CLIENT_SETTINGS.THREADS_APP_SECRET : undefined,
    THREADS_API_URL: `${base}/threads`,
    THREADS_AUTH_URL: `${base}/threads-auth`,
    GOOGLE_CLIENT_ID: configured ? CLIENT_SETTINGS.GOOGLE_CLIENT_ID : undefined,
    GOOGLE_CLIENT_SECRET: configured ? CLIENT_SETTINGS.GOOGLE_CLIENT_SECRET : undefined,
    YOUTUBE_API_URL: `${base}/youtube`,
    GOOGLE_AUTH_URL: `${base}/google-auth`,
    GOOGLE_TOKEN_URL: `${base}/google`,
  };
  const settings = networkSettings(cfg);
  const key = randomBytes(32);
  const box = createSecretBox({ current: 1, keys: { 1: key } });
  const deps: AccountDeps = {
    db: auth.db,
    box,
    settings,
    appUrl: auth.deps.appUrl,
    mailer: auth.mailer,
    now: () => auth.clock.now,
  };
  await auth.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", socialEnabled: true },
    { slug: "stackly", name: "Stackly", socialEnabled: true },
  ]);
  const owner = await createSession(auth.deps, { memberId: auth.ownerId });
  const ownerSession: Session = { memberId: auth.ownerId, sessionId: owner.session.id };
  return {
    auth,
    deps,
    cfg,
    mockUrl: base,
    secretKeyHex: key.toString("hex"),
    logs: [],
    actor: { memberId: auth.ownerId, email: "owner@example.com", name: "Owner" },
    ownerSession,
    async addSocialManager(email, scope) {
      const [role] = await auth.db.select().from(roles).where(eq(roles.builtInKey, "social_manager"));
      const [row] = await auth.db
        .insert(members)
        .values({ email, roleId: role!.id, appScope: scope })
        .returning({ id: members.id });
      const created = await createSession(auth.deps, { memberId: row!.id });
      return { memberId: row!.id, session: { memberId: row!.id, sessionId: created.session.id } };
    },
    async consent(authorizeUrl, extra = {}) {
      const url = new URL(authorizeUrl);
      for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
      const response = await fetch(url, { redirect: "manual" });
      const location = response.headers.get("location");
      if (!location) throw new Error(`mock sign-in did not redirect (status ${response.status})`);
      return new URL(location).searchParams;
    },
    async close() {
      await mock.close();
      await auth.close();
    },
  };
}
