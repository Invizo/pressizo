import type { Db } from "@studio/core/db/client";
import { record } from "@studio/core/activity/record";
import { githubInstallations, repoConnection } from "@studio/core/db/schema";
import { buildManifest, orgLogin, webhookBase } from "./app-manifest";
import { signCreateState, verifyCreateState } from "./app-state";
import { GITHUB_APP_GROUP, type CredentialStore, type CredentialValues } from "./credential-store";

/** What creating the App from the Integrations page needs from outside. */
export type AppSetupDeps = {
  db: Db;
  store: CredentialStore;
  apiUrl: string;
  webUrl: string;
  /** APP_URL: where GitHub sends the browser back, and the webhook unless webhookBaseUrl is set. */
  appUrl: string;
  /** WEBHOOK_BASE_URL: the public address for webhooks when APP_URL is local (a tunnel). */
  webhookBaseUrl?: string | null;
  /** The server's signing secret (the one the install state uses). */
  secret: string;
  /** True when every GITHUB_APP_* value is set in the environment. Then nothing is created or removed here. */
  environmentComplete: boolean;
  now?: () => Date;
  fetch?: typeof fetch;
};

export type SetupActor = {
  memberId: string | null;
  email: string | null;
  name: string | null;
  ip?: string | null;
};

export const APP_SETUP_MESSAGES = {
  exists: "The GitHub App is already set up. Remove the stored setup first if you want to create it again.",
  organization:
    "Enter the organization's name as it appears in its GitHub address. For github.com/example-org that is example-org.",
  environment: "The GitHub App values come from the server's settings. Change them there.",
  state:
    "The return from GitHub did not match the request that started it, or it took too long. Nothing was saved. Start again with Create the Studio's App.",
  expired:
    "GitHub no longer accepts this setup, usually because more than an hour passed. Nothing was saved. Start again with Create the Studio's App.",
  busy: "GitHub is limiting requests right now. Nothing was saved. Wait a minute, then start again.",
  unavailable:
    "The Studio could not reach GitHub to finish the setup. Nothing was saved. Try again in a minute.",
  connected: "A repository is connected. Disconnect it first, then remove the stored setup.",
} as const;

export type AppStatus = {
  source: "environment" | "stored" | "unreadable" | "none";
  slug: string | null;
  updatedAt: Date | null;
  webhookActive: boolean | null;
};

/** Where the App's values come from, for the Integrations page. Never carries a secret. */
export async function githubAppStatus(deps: AppSetupDeps): Promise<AppStatus> {
  if (deps.environmentComplete)
    return { source: "environment", slug: null, updatedAt: null, webhookActive: null };
  const read = await deps.store.get(GITHUB_APP_GROUP);
  if (read.ok)
    return {
      source: "stored",
      slug: read.values.slug ?? null,
      updatedAt: read.updatedAt,
      webhookActive: read.values.webhookActive === "true",
    };
  return {
    source: read.reason === "unreadable" ? "unreadable" : "none",
    slug: null,
    updatedAt: null,
    webhookActive: null,
  };
}

export type StartResult =
  | { ok: true; url: string; manifest: string; webhookActive: boolean }
  | { ok: false; code: "exists" | "organization"; message: string };

/**
 * The form the browser posts to GitHub: the address (with the state) and the manifest JSON. `organization` comes from
 * the request: null puts the App on the person's own account, a name puts it in that organization. Anything else is
 * refused, so a lost answer never creates the App on the wrong account.
 */
export async function startAppCreation(
  deps: AppSetupDeps,
  memberId: string,
  organization: unknown,
): Promise<StartResult> {
  if (deps.environmentComplete || (await deps.store.status(GITHUB_APP_GROUP)).set)
    return { ok: false, code: "exists", message: APP_SETUP_MESSAGES.exists };
  const org = typeof organization === "string" ? orgLogin(organization) : null;
  if (organization !== null && !org)
    return { ok: false, code: "organization", message: APP_SETUP_MESSAGES.organization };
  const plan = buildManifest({
    appUrl: deps.appUrl,
    webhookBaseUrl: deps.webhookBaseUrl,
    webUrl: deps.webUrl,
    org,
  });
  const url = new URL(plan.action);
  url.searchParams.set("state", signCreateState(deps.secret, memberId, deps.now?.()));
  return {
    ok: true,
    url: url.toString(),
    manifest: JSON.stringify(plan.manifest),
    webhookActive: plan.webhookActive,
  };
}

export type CompleteResult =
  | { ok: true; slug: string; webhookActive: boolean }
  | { ok: false; code: "state" | "expired" | "busy" | "unavailable" | "exists"; message: string };

type Converted = {
  id: number | string;
  slug: string;
  pem: string;
  webhook_secret: string;
  client_id: string;
  client_secret: string;
};

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function parseConverted(json: unknown): Converted | null {
  const j = json as Record<string, unknown> | null;
  if (!j || typeof j !== "object") return null;
  if (!(typeof j.id === "number" || text(j.id))) return null;
  if (![j.slug, j.pem, j.webhook_secret, j.client_id, j.client_secret].every(text)) return null;
  return j as unknown as Converted;
}

/**
 * The return from GitHub: checks the state, swaps the code for the App's values on the server (the code is never
 * shown), stores them sealed and logs the change without any value. Nothing is stored on any failure.
 */
export async function completeAppCreation(
  deps: AppSetupDeps,
  actor: SetupActor,
  memberId: string,
  input: { code: string | null; state: string | null },
): Promise<CompleteResult> {
  const fail = (code: Exclude<CompleteResult, { ok: true }>["code"]): CompleteResult => ({
    ok: false,
    code,
    message: APP_SETUP_MESSAGES[code],
  });
  if (!verifyCreateState(deps.secret, memberId, input.state, deps.now?.())) return fail("state");
  if (deps.environmentComplete || (await deps.store.status(GITHUB_APP_GROUP)).set) return fail("exists");
  if (!input.code || !/^[A-Za-z0-9_-]{8,128}$/.test(input.code)) return fail("expired");

  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(
      `${deps.apiUrl.replace(/\/$/, "")}/app-manifests/${encodeURIComponent(input.code)}/conversions`,
      {
        method: "POST",
        headers: { accept: "application/vnd.github+json", "user-agent": "pressizo" },
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    return fail("unavailable");
  }
  if (response.status === 404 || response.status === 410 || response.status === 422) return fail("expired");
  if (response.status === 429 || response.status === 403) return fail("busy");
  if (response.status !== 201 && response.status !== 200) return fail("unavailable");
  const converted = parseConverted(await response.json().catch(() => null));
  if (!converted) return fail("unavailable");

  const webhookActive = webhookBase(deps) !== null;
  const values: CredentialValues = {
    appId: String(converted.id),
    slug: converted.slug,
    privateKey: converted.pem,
    webhookSecret: converted.webhook_secret,
    clientId: converted.client_id,
    clientSecret: converted.client_secret,
    webhookActive: String(webhookActive),
  };
  await deps.store.save(GITHUB_APP_GROUP, values, actor);
  await record(deps.db, {
    action: "github.app_created",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
    targetType: "credentials",
    targetId: GITHUB_APP_GROUP,
    targetLabel: "GitHub App",
    details: { group: GITHUB_APP_GROUP, webhookActive },
  });
  return { ok: true, slug: converted.slug, webhookActive };
}

export type RemoveResult = { ok: true } | { ok: false; code: "environment" | "connected"; message: string };

/** Clears the stored App. Refused while a repository is connected (saving would stop) or when the environment holds the values. */
export async function removeStoredApp(deps: AppSetupDeps, actor: SetupActor): Promise<RemoveResult> {
  if (deps.environmentComplete)
    return { ok: false, code: "environment", message: APP_SETUP_MESSAGES.environment };
  const [connection] = await deps.db.select({ id: repoConnection.id }).from(repoConnection).limit(1);
  if (connection) return { ok: false, code: "connected", message: APP_SETUP_MESSAGES.connected };
  // Approvals belong to this App. Another App has its own installations, and an Owner approves those again.
  await deps.db.delete(githubInstallations);
  await deps.store.clear(GITHUB_APP_GROUP, actor);
  await record(deps.db, {
    action: "github.app_removed",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
    targetType: "credentials",
    targetId: GITHUB_APP_GROUP,
    targetLabel: "GitHub App",
    details: { group: GITHUB_APP_GROUP },
  });
  return { ok: true };
}
