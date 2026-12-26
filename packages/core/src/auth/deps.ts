import type { Db } from "../db/client";
import type { Mailer } from "../mail/mailer";
import type { ProxyTrust } from "./http";

/** What the sign-in code needs from the outside; tests replace the clock and the mailer. */
export type AuthDeps = {
  db: Db;
  /** AUTH_SECRET: keys the hashes of codes and session tokens. */
  secret: string;
  /** APP_URL: the one origin allowed to send state-changing requests. */
  appUrl: string;
  /** Whether a proxy names the caller's address, and in which header: auth/http.ts. */
  trustProxy: ProxyTrust;
  mailer: Mailer;
  now?: () => Date;
};

export const clock = (deps: Pick<AuthDeps, "now">): Date => (deps.now ? deps.now() : new Date());
