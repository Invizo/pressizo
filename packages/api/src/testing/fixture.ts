import { generateKeyPairSync } from "node:crypto";
import type { ObjectStore } from "@studio/core/media/storage";
import { enterRequest } from "@studio/core/logging/context";
import { readToolSettings, setToolSettings, type ToolSettings } from "@studio/core/tools/access";
import { resolveBearer, narrow } from "@studio/core/tools/bearer";
import type { ToolCaller } from "@studio/core/tools/guard";
import type { ToolScope } from "@studio/core/tools/scopes";
import { createAccessToken } from "@studio/core/tools/tokens";
import type { GithubDeps } from "@studio/github/deps";
import { approveForTest, TEST_WEBHOOK_SECRET } from "@studio/github/testing";
import { createPublishFixture, type PublishFixture } from "@studio/networks/publishing/testing";
import { CATALOGUE } from "../catalogue";
import type { StudioDeps } from "../operation";
import { runOperation, type CallResult } from "../run";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read answers of every shape
export type AnyJson = any;
export type BuiltInRole = "owner" | "admin" | "editor" | "writer" | "social_manager" | "viewer";
export type CallerOptions = {
  role?: BuiltInRole;
  /** The member's apps; null is every app. */
  memberApps?: string[] | null;
  /** The token's own limit. */
  tokenApps?: string[] | null;
  scopes?: ToolScope[];
};

export type StudioFixture = PublishFixture & {
  studio: StudioDeps;
  github: GithubDeps;
  /** Changes the workspace settings for tools. Starts as everyone, publishing allowed. */
  settings: (change: Partial<ToolSettings>) => Promise<void>;
  /** A new member with this role and a token of theirs. */
  token: (options?: CallerOptions) => Promise<{ token: string; memberId: string }>;
  /** The caller behind a token as the guard sees it now, without counting the call. */
  callerOf: (token: string) => Promise<ToolCaller>;
  /** Runs one operation of the catalogue as a tool would. */
  call: (token: string, name: string, input?: unknown, repeatKey?: string) => Promise<CallResult>;
  /** As `call`, and fails the test when the call was refused. */
  ok: (token: string, name: string, input?: unknown, repeatKey?: string) => Promise<Record<string, AnyJson>>;
};

/** One database with the mock networks, the mock GitHub and files in memory: everything an operation can reach. */
export async function createStudioFixture(): Promise<StudioFixture> {
  const base = await createPublishFixture();
  const { auth } = base;
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const github: GithubDeps = {
    db: auth.db,
    config: {
      apiUrl: `${base.mockUrl}/github`,
      webUrl: `${base.mockUrl}/github-web`,
      appId: "12345",
      appSlug: "studio-app",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      webhookSecret: TEST_WEBHOOK_SECRET,
      clientId: "test-only-client-id",
      clientSecret: "test-only-client-secret",
      tokenUrl: `${base.mockUrl}/github-web/login/oauth/access_token`,
    },
    mailer: auth.mailer,
    appUrl: auth.deps.appUrl,
    now: () => auth.clock.now,
  };
  await approveForTest(github);
  const timeZone = "Europe/Berlin";
  const store: ObjectStore = base.store;
  const studio: StudioDeps = {
    db: auth.db,
    auth: auth.deps,
    timeZone,
    appUrl: auth.deps.appUrl,
    media: () => ({ db: auth.db, store }),
    accounts: async () => base.deps,
    publishing: async () => base.publish,
    posts: async () => ({ db: auth.db, timeZone, github, store }),
    now: () => auth.clock.now,
  };
  const owner = { memberId: auth.ownerId, email: "owner@example.com", name: "Owner", ip: null };
  const settings = async (change: Partial<ToolSettings>) => {
    const result = await setToolSettings(auth.db, owner, { ...(await readToolSettings(auth.db)), ...change });
    if (!result.ok) throw new Error(result.message);
  };
  await settings({ access: "everyone", publishing: true });
  let count = 0;
  const callerOf = async (token: string): Promise<ToolCaller> => {
    const found = await resolveBearer(auth.deps, token, auth.clock.now);
    if (!found) throw new Error("the token does not work");
    const current = await readToolSettings(auth.db);
    return {
      session: narrow(found.full, found.credential.scopes, current),
      credential: found.credential,
      settings: current,
      via: { kind: "api", name: found.credential.name },
      ip: null,
    };
  };
  const call = async (token: string, name: string, input: unknown = {}, repeatKey?: string) => {
    const operation = CATALOGUE.find((o) => o.name === name);
    if (!operation) throw new Error(`no operation ${name}`);
    enterRequest("test-request-0001");
    return runOperation(studio, await callerOf(token), operation, input, repeatKey ?? null);
  };
  return Object.assign(base, {
    studio,
    github,
    settings,
    callerOf,
    call,
    async token({ role = "owner", memberApps = null, tokenApps = null, scopes }: CallerOptions = {}) {
      const memberId =
        role === "owner"
          ? auth.ownerId
          : (await base.memberWithRole(`${role}-${++count}@example.com`, role, memberApps)).memberId;
      const made = await createAccessToken(
        auth.deps,
        { memberId, email: `${role}@example.com`, name: role, ip: null, appScope: memberApps },
        { name: `${role} tool`, scopes: scopes ?? ["read", "write", "publish"], days: 30, apps: tokenApps },
      );
      if (!made.ok) throw new Error(made.message);
      return { token: made.token, memberId };
    },
    async ok(token: string, name: string, input: unknown = {}, repeatKey?: string) {
      const result = await call(token, name, input, repeatKey);
      if (!result.ok) throw new Error(`${name}: ${result.status} ${JSON.stringify(result.error)}`);
      return result.data as Record<string, AnyJson>;
    },
  });
}
