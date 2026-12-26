import type { NetworkId } from "../media-limits";
import { PROVIDERS } from "./providers";
import { redirectUri } from "./config";
import type { AccountDeps, ProviderContext } from "./types";

export const nowOf = (deps: Pick<AccountDeps, "now">): Date => (deps.now ? deps.now() : new Date());

export function providerContext(deps: AccountDeps, network: NetworkId): ProviderContext {
  return {
    settings: deps.settings[network],
    redirectUri: redirectUri(deps.appUrl, network),
    fetch: deps.fetch ?? ((input, init) => fetch(input, init)),
    now: () => nowOf(deps),
  };
}

export const provider = (network: NetworkId) => PROVIDERS[network];

/** null means every app (an unscoped member). */
export type Scope = string[] | null;
