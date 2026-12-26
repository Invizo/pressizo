import { record } from "@studio/core/activity/record";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { clientIp } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { type SetupActor, type SetupDeps } from "@studio/networks/setup";
import type { AccountDeps } from "@studio/networks/accounts/types";
import { accountDeps, credentialStore } from "./accounts";
import { authDeps } from "./auth";

/** Network settings from the environment and from what an Owner saved in the Studio. */
export function setupDeps(): SetupDeps {
  return {
    cfg: config(),
    store: credentialStore(),
    audit: (event) => record(db(), event),
  };
}

/** Same as accountDeps(), which already includes the in-page setup. Kept so the connect routes read as before. */
export const accountDepsWithSetup = (): Promise<AccountDeps> => accountDeps();

export function setupActor(session: ResolvedSession, request: Request): SetupActor {
  return {
    memberId: session.member.id,
    email: session.member.email,
    name: session.member.name,
    ip: clientIp(request.headers, authDeps().trustProxy),
  };
}
