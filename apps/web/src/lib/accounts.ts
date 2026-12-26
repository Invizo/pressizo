import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { config } from "@studio/core/config";
import { createSecretBox, keyRingFromConfig, type SecretBox } from "@studio/core/crypto/secrets";
import { db } from "@studio/core/db/client";
import { wireCredentialStore } from "@studio/networks/credential-wiring";
import { resolveNetworkSettings } from "@studio/networks/setup";
import type { CredentialStore } from "@studio/networks/credential-store";
import type { Session } from "@studio/networks/accounts/connect";
import type { AccountActor, AccountDeps } from "@studio/networks/accounts/types";
import { authDeps } from "./auth";
import { credentialStore as coreCredentialStore } from "./credentials";

let box: SecretBox | undefined;

/** The store of network setup values saved in the Studio: the shared encrypted store seen through the network setup's interface. */
export function credentialStore(): CredentialStore {
  return wireCredentialStore(coreCredentialStore());
}

/**
 * The social account code's view of this process: database, encryption key from the environment, mail, and the
 * network settings from the environment or, where it has no complete set, from what an Owner saved in the Studio.
 */
export async function accountDeps(): Promise<AccountDeps> {
  const cfg = config();
  box ??= createSecretBox(keyRingFromConfig(cfg));
  return {
    db: db(),
    box,
    settings: await resolveNetworkSettings(cfg, credentialStore()),
    appUrl: cfg.APP_URL,
    mailer: authDeps().mailer,
  };
}

/** The member behind an action, always as themselves (never a previewed role). */
export function accountActor(session: ResolvedSession, request: Request): AccountActor {
  return {
    memberId: session.member.id,
    email: session.member.email,
    name: session.member.name,
    ip: clientIp(request.headers, authDeps().trustProxy),
  };
}

/** The browser session an OAuth state is bound to. */
export const browserSession = (session: ResolvedSession): Session => ({
  memberId: session.member.id,
  sessionId: session.session.id,
});

/** Apps a member may link accounts to: null means every app. */
export const accountScope = (session: ResolvedSession): string[] | null => session.member.appScope;
