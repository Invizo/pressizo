import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { config, type Config } from "@studio/core/config";
import { createSecretBox, keyRingFromConfig } from "@studio/core/crypto/secrets";
import { withStoredCredentials } from "@studio/core/credentials/resolve";
import {
  createCredentialStore,
  type CredentialActor,
  type CredentialStore,
} from "@studio/core/credentials/store";
import { db } from "@studio/core/db/client";
import { authDeps } from "./auth";

/**
 * Next bundles pages and route handlers separately, so a module level variable can exist once per bundle. The
 * store lives on `globalThis` so every bundle shares one instance and one read cache: a save made by a route
 * (Connect with GitHub, Save setup) is then seen by the page that renders right after it.
 */
const holder = globalThis as typeof globalThis & { __studioCredentialStore?: CredentialStore };

/**
 * The one credential store of this process (so its short read cache is shared). SERVER ONLY.
 * Every route that reads status or changes it must first call
 * `guardRequest(request, "workspace.setup")` (Owner only); the store itself does not check permission.
 */
export function credentialStore(): CredentialStore {
  holder.__studioCredentialStore ??= createCredentialStore({
    db: db(),
    box: createSecretBox(keyRingFromConfig(config())),
    // Next to the mock servers the browser tests change the rows themselves and wait for this cache each time.
    ...(config().MOCK_PROVIDERS ? { cacheMs: 300 } : {}),
  });
  return holder.__studioCredentialStore;
}

/** The configuration with stored setup values applied where the environment has no complete set. */
export async function effectiveConfig(): Promise<Config> {
  return withStoredCredentials(config(), credentialStore());
}

/** The acting member, always as themselves (never a previewed role). */
export function credentialActor(session: ResolvedSession, request: Request): CredentialActor {
  return {
    memberId: session.member.id,
    email: session.member.email,
    name: session.member.name,
    ip: clientIp(request.headers, authDeps().trustProxy),
  };
}
