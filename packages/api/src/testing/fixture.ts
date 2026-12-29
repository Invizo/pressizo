import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretBox } from "@studio/core/crypto/secrets";
import type { ObjectStore } from "@studio/core/media/storage";
import { enterRequest } from "@studio/core/logging/context";
import { testStorageConfig } from "@studio/core/testing/env";
import { readToolSettings, setToolSettings, type ToolSettings } from "@studio/core/tools/access";
import { resolveBearer, narrow } from "@studio/core/tools/bearer";
import type { ToolCaller } from "@studio/core/tools/guard";
import type { ToolScope } from "@studio/core/tools/scopes";
import { createAccessToken } from "@studio/core/tools/tokens";
import type { GithubDeps } from "@studio/github/deps";
import { approveForTest, TEST_WEBHOOK_SECRET } from "@studio/github/testing";
import { createPublishFixture, type PublishFixture } from "@studio/networks/publishing/testing";
import type { ChangeAbout } from "@studio/core/assistant/types";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { aboutChange } from "../assistant/about";
import { assistantCaller } from "../assistant/caller";
import { CATALOGUE, EVERYTHING } from "../catalogue";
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

/** `sessionId`: the sign-in of the browser they use. */
type AssistantOptions = { apps?: string[] | null; sessionId?: string };
/** The assistant of one member, as it acts once they have applied a change. */
export type AssistantOf = {
  session: GuardSession & { memberId: string };
  call: (name: string, input?: unknown) => Promise<CallResult>;
  /** As `call`, and fails the test when it was refused. */
  ok: (name: string, input?: unknown) => Promise<Record<string, AnyJson>>;
  /** What the card says about a change before it is applied. */
  card: (name: string, input?: unknown) => Promise<ChangeAbout>;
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
  /** The assistant of a new member with this role, of the Owner, or of a member there is. */
  assistant: (who: BuiltInRole | AssistantOf["session"], options?: AssistantOptions) => Promise<AssistantOf>;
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
  const backup = {
    db: auth.db,
    box: createSecretBox({ current: 1, keys: { 1: randomBytes(32) } }),
    // A Studio on this computer, so that the local S3 server may be used.
    appUrl: "http://localhost:3010",
    media: testStorageConfig(`studio-media-${randomBytes(4).toString("hex")}`),
    start: { zone: timeZone, retentionDays: 30, now: () => auth.clock.now },
    dir: await mkdtemp(join(tmpdir(), "studio-backup-")),
  };
  const close = base.close;
  const studio: StudioDeps = {
    db: auth.db,
    auth: auth.deps,
    timeZone,
    appUrl: auth.deps.appUrl,
    media: () => ({ db: auth.db, store }),
    accounts: async () => base.deps,
    publishing: async () => base.publish,
    posts: async () => ({ db: auth.db, timeZone, github, store }),
    ai: () => ({ db: auth.db, envModel: undefined }),
    backup: async () => backup,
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
    async close() {
      await close();
      await rm(backup.dir, { recursive: true, force: true });
    },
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
    async assistant(
      who: BuiltInRole | AssistantOf["session"],
      { apps = null, sessionId }: AssistantOptions = {},
    ) {
      const session =
        typeof who !== "string"
          ? who
          : who !== "owner"
            ? await base.memberWithRole(`${who}-${++count}@example.com`, who, apps)
            : {
                ...base.ownerGuard,
                role: { ...base.ownerGuard.role, key: "owner", name: "Owner" },
                memberId: auth.ownerId,
              };
      const caller = assistantCaller(session, null, sessionId);
      const find = (name: string) => {
        const operation = EVERYTHING.find((o) => o.name === name);
        if (!operation) throw new Error(`no operation ${name}`);
        return operation;
      };
      const run = async (name: string, input: unknown = {}) => {
        enterRequest("test-request-0001");
        return runOperation(studio, caller, find(name), input);
      };
      return {
        session,
        call: run,
        async ok(name: string, input: unknown = {}) {
          const result = await run(name, input);
          if (!result.ok) throw new Error(`${name}: ${result.status} ${JSON.stringify(result.error)}`);
          return result.data as Record<string, AnyJson>;
        },
        async card(name: string, input: unknown = {}) {
          const operation = find(name);
          const values = operation.input.parse(input) as Record<string, unknown>;
          const result = await aboutChange(studio, caller, operation, values);
          if (!result.ok) throw new Error(`${name}: ${JSON.stringify(result.error)}`);
          return result.about;
        },
      };
    },
    async ok(token: string, name: string, input: unknown = {}, repeatKey?: string) {
      const result = await call(token, name, input, repeatKey);
      if (!result.ok) throw new Error(`${name}: ${result.status} ${JSON.stringify(result.error)}`);
      return result.data as Record<string, AnyJson>;
    },
  });
}
