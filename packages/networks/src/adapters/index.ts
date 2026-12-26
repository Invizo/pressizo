/**
 * The one entry point the composer and the publisher use.
 *
 *   import { adapterFor, limitsFor } from "@studio/networks/adapters";
 *   const adapter = adapterFor("x", { settings: settings.x });      // deps are injected, nothing read from env
 *   const { account, credentials } = await getAccountCredentials(accountDeps, accountId);
 *   try { await adapter.publish(credentials, { externalId: account.externalId }, post, attemptId); }
 *   catch (e) { if (e instanceof AuthRevokedError) await markReconnectNeeded(...); }
 */
import type { NetworkId } from "../media-limits";
import { NETWORK_LIMITS } from "./limits";
import { createBlueskyAdapter } from "./bluesky";
import { createFacebookAdapter } from "./facebook";
import { createInstagramAdapter } from "./instagram";
import { createLinkedInAdapter } from "./linkedin";
import { createThreadsAdapter } from "./threads";
import { createXAdapter } from "./x";
import { createYouTubeAdapter } from "./youtube";
import type { AdapterDeps, NetworkAdapter, NetworkLimits } from "./types";

export * from "./types";
export * from "./errors";
export { NETWORK_LIMITS } from "./limits";
export { graphemeLength, threadsLength, xLength } from "./counting";

type Factory = (deps: AdapterDeps) => NetworkAdapter;
const factories: Partial<Record<NetworkId, Factory>> = {
  x: createXAdapter,
  linkedin: createLinkedInAdapter,
  bluesky: createBlueskyAdapter,
  facebook: createFacebookAdapter,
  instagram: createInstagramAdapter,
  threads: createThreadsAdapter,
  youtube: createYouTubeAdapter,
};

export const limitsFor = (network: NetworkId): NetworkLimits => NETWORK_LIMITS[network];

export function adapterFor(network: NetworkId, deps: AdapterDeps): NetworkAdapter {
  const factory = factories[network];
  if (!factory) throw new Error(`No adapter is registered for ${network}`);
  return factory(deps);
}

export const registeredNetworks = (): NetworkId[] => Object.keys(factories) as NetworkId[];
