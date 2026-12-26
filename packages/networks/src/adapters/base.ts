import { PROVIDERS } from "../accounts/providers";
import type { Credentials, ProviderContext, Target } from "../accounts/types";
import type { NetworkId } from "../media-limits";
import { NETWORK_NAMES } from "../media-limits";
import { NetworkCallError } from "../accounts/types";
import { AuthRevokedError, classify } from "./errors";
import { createHttp } from "./http";
import type { AdapterDeps, NetworkAdapter } from "./types";

/** Sign-in, refresh, listing and revoke reuse the connect flow's provider so there is one copy of each. */
export function authMethods(
  network: NetworkId,
  deps: AdapterDeps,
): Pick<NetworkAdapter, "authorizeUrl" | "exchangeCode" | "refresh" | "listTargets" | "revoke"> {
  const provider = PROVIDERS[network];
  const now = deps.now ?? (() => new Date());
  const ctx = (redirectUri: string): ProviderContext => ({
    settings: deps.settings,
    redirectUri,
    fetch: deps.fetch ?? fetch,
    now,
  });
  const label = NETWORK_NAMES[network];
  // The connect flow throws NetworkCallError; publishing code only deals in the three classes.
  const wrap = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof NetworkCallError) {
        if (error.revoked) throw new AuthRevokedError(error.message, error.status);
        throw classify(
          { status: error.status, code: "", message: error.message, retryAfterSeconds: null, resetAt: null },
          label,
          now(),
        );
      }
      throw error;
    }
  };
  return {
    authorizeUrl: ({ state, pkce, redirectUri }) =>
      network === "bluesky"
        ? null
        : provider.authorizeUrl(ctx(redirectUri), { state, challenge: pkce?.challenge ?? null }),
    exchangeCode: ({ code, verifier, redirectUri }) =>
      wrap(async () => (await provider.exchange(ctx(redirectUri), { code, verifier })).credentials),
    refresh: (credentials: Credentials) =>
      wrap(async () => {
        if (!provider.refresh) return credentials;
        return provider.refresh(ctx(""), credentials);
      }),
    listTargets: (credentials: Credentials): Promise<Target[]> =>
      wrap(() => provider.discover(ctx(""), { credentials, grantedScopes: null })),
    revoke: (credentials: Credentials) => wrap(() => provider.revoke(ctx(""), credentials)),
  };
}

export const httpFor = (deps: AdapterDeps, network: NetworkId) => createHttp(deps, NETWORK_NAMES[network]);

/** Newest first, then trimmed: most findRecent answers are short lists. */
export const sinceIso = (since: Date) => since.toISOString();
