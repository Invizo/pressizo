import type { Config } from "@studio/core/config";
import { withStoredCredentials } from "@studio/core/credentials/resolve";
import type { CredentialStore as CoreCredentialStore } from "@studio/core/credentials/store";
import { GITHUB_APP_GROUP, type CredentialStore } from "./credential-store";

/** What the GitHub code needs from the environment. Null from githubConfigFrom means the App is not set up. */
export type GithubConfig = {
  apiUrl: string;
  webUrl: string;
  appId: string;
  appSlug: string;
  privateKey: string;
  webhookSecret: string;
  /** For the sign-in that proves a member has access to an installation. Null when the server's settings lack them. */
  clientId: string | null;
  clientSecret: string | null;
  tokenUrl: string;
};

/** The private key may be stored with literal "\n" sequences in a one line variable. */
export function normalizePrivateKey(raw: string): string {
  return raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
}

type GithubEnv = Pick<
  Config,
  | "GITHUB_API_URL"
  | "GITHUB_WEB_URL"
  | "GITHUB_APP_ID"
  | "GITHUB_APP_SLUG"
  | "GITHUB_APP_PRIVATE_KEY"
  | "GITHUB_WEBHOOK_SECRET"
  | "GITHUB_APP_CLIENT_ID"
  | "GITHUB_APP_CLIENT_SECRET"
  | "GITHUB_TOKEN_URL"
>;

const addresses = (cfg: GithubEnv) => {
  const webUrl = cfg.GITHUB_WEB_URL.replace(/\/$/, "");
  return {
    apiUrl: cfg.GITHUB_API_URL.replace(/\/$/, ""),
    webUrl,
    tokenUrl: cfg.GITHUB_TOKEN_URL ?? `${webUrl}/login/oauth/access_token`,
  };
};

/** True when every GitHub App value is set in the environment. Then the environment wins over stored values. */
export const githubEnvironmentComplete = (cfg: GithubEnv): boolean => githubConfigFrom(cfg) !== null;

export type ResolvedGithubConfig = {
  config: GithubConfig | null;
  /** Where the values came from; "unreadable" means stored values exist but the encryption key no longer opens them. */
  source: "environment" | "stored" | "unreadable" | "none";
};

/**
 * One place that decides which GitHub App values the Studio uses: a complete environment set, else the stored set,
 * else not set up. The addresses (API and web) always come from the environment.
 */
export async function resolveGithubConfig(
  cfg: GithubEnv,
  store: CredentialStore,
): Promise<ResolvedGithubConfig> {
  const fromEnv = githubConfigFrom(cfg);
  if (fromEnv) return { config: fromEnv, source: "environment" };
  const read = await store.get(GITHUB_APP_GROUP);
  if (!read.ok) return { config: null, source: read.reason === "unreadable" ? "unreadable" : "none" };
  const v = read.values;
  if (!v.appId || !v.slug || !v.privateKey || !v.webhookSecret) return { config: null, source: "none" };
  return {
    config: {
      ...addresses(cfg),
      appId: v.appId,
      appSlug: v.slug,
      privateKey: normalizePrivateKey(v.privateKey),
      webhookSecret: v.webhookSecret,
      clientId: v.clientId || null,
      clientSecret: v.clientSecret || null,
    },
    source: "stored",
  };
}

export function githubConfigFrom(cfg: GithubEnv): GithubConfig | null {
  if (!cfg.GITHUB_APP_ID || !cfg.GITHUB_APP_SLUG || !cfg.GITHUB_APP_PRIVATE_KEY || !cfg.GITHUB_WEBHOOK_SECRET)
    return null;
  return {
    ...addresses(cfg),
    appId: cfg.GITHUB_APP_ID,
    appSlug: cfg.GITHUB_APP_SLUG,
    privateKey: normalizePrivateKey(cfg.GITHUB_APP_PRIVATE_KEY),
    webhookSecret: cfg.GITHUB_WEBHOOK_SECRET,
    clientId: cfg.GITHUB_APP_CLIENT_ID ?? null,
    clientSecret: cfg.GITHUB_APP_CLIENT_SECRET ?? null,
  };
}

/** The GitHub App values from the environment if complete, else from the encrypted store, else null (not set up). */
export async function githubConfigResolved(
  cfg: Config,
  store: Pick<CoreCredentialStore, "get">,
): Promise<GithubConfig | null> {
  return githubConfigFrom(await withStoredCredentials(cfg, store));
}
