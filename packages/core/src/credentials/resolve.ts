import type { Config } from "../config";
import { CREDENTIAL_GROUPS, GROUP_DEFS, type CredentialGroup } from "./groups";
import type { CredentialStore, CredentialValues, StoredGet } from "./store";

/**
 * Where a group's values come from. Per group: a COMPLETE set in the environment (every required
 * variable present) wins and the stored values are ignored; otherwise stored values; otherwise
 * none (the feature is "not set up"). A partial environment never mixes with stored values.
 */
export type CredentialSource = "environment" | "stored" | "none";

export type ResolvedGroup = {
  group: CredentialGroup;
  source: CredentialSource;
  /** Field name to value. Empty when source is "none". Server side only: holds secrets. */
  values: CredentialValues;
  /** The stored values exist but cannot be opened (key replaced). Source is "none" or "environment". */
  unreadable: boolean;
};

type EnvLike = Record<string, unknown>;

function fromEnvironment(group: CredentialGroup, env: EnvLike): CredentialValues | null {
  const values: CredentialValues = {};
  for (const f of GROUP_DEFS[group].fields) {
    if (!f.env) continue;
    const raw = env[f.env];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (value) values[f.field] = value;
    else if (f.required) return null;
  }
  return values;
}

/** Pure precedence rule: environment complete set, else stored, else none. */
export function resolveGroup(group: CredentialGroup, env: EnvLike, stored: StoredGet): ResolvedGroup {
  const unreadable = stored.state === "unreadable";
  const fromEnv = fromEnvironment(group, env);
  if (fromEnv) return { group, source: "environment", values: fromEnv, unreadable };
  if (stored.state === "set") return { group, source: "stored", values: stored.values, unreadable: false };
  return { group, source: "none", values: {}, unreadable };
}

/** Every group resolved, with one read of the store per group. */
export async function resolveAll(
  env: EnvLike,
  store: Pick<CredentialStore, "get">,
): Promise<Record<CredentialGroup, ResolvedGroup>> {
  const entries = await Promise.all(
    CREDENTIAL_GROUPS.map(async (g) => [g, resolveGroup(g, env, await store.get(g))] as const),
  );
  return Object.fromEntries(entries) as Record<CredentialGroup, ResolvedGroup>;
}

/**
 * The configuration with each group's winning values written into the same fields the environment
 * fills (GITHUB_APP_ID, X_CLIENT_ID, ...). Everything that already reads a Config (githubConfigFrom,
 * networkSettings) works unchanged on the result. Where the environment is incomplete and stored
 * values exist, the stored set replaces the partial environment fields (both, not a mix).
 */
export async function withStoredCredentials(
  cfg: Config,
  store: Pick<CredentialStore, "get">,
): Promise<Config> {
  const resolved = await resolveAll(cfg as unknown as EnvLike, store);
  const next: Record<string, unknown> = { ...cfg };
  for (const group of CREDENTIAL_GROUPS) {
    const r = resolved[group];
    if (r.source !== "stored") continue;
    for (const f of GROUP_DEFS[group].fields) {
      if (f.env) next[f.env] = r.values[f.field];
    }
  }
  return next as Config;
}

/** For the setup screens: which source is active per group, without any value. */
export async function credentialSources(
  cfg: Config,
  store: Pick<CredentialStore, "get">,
): Promise<Record<CredentialGroup, { source: CredentialSource; unreadable: boolean }>> {
  const resolved = await resolveAll(cfg as unknown as EnvLike, store);
  return Object.fromEntries(
    CREDENTIAL_GROUPS.map((g) => [g, { source: resolved[g].source, unreadable: resolved[g].unreadable }]),
  ) as Record<CredentialGroup, { source: CredentialSource; unreadable: boolean }>;
}
