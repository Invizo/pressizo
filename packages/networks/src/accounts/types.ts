import type { Db } from "@studio/core/db/client";
import type { Mailer } from "@studio/core/mail/mailer";
import type { SecretBox } from "@studio/core/crypto/secrets";
import type { NetworkId } from "../media-limits";
import type { LinkedInApp } from "../setup-shapes";
import type { NetworkSettings } from "./config";

/** What is kept sealed in `social_accounts.credentials_enc`. Never leaves the server. */
export type Credentials = {
  accessToken: string;
  refreshToken?: string;
  /** ISO time the access token stops working; absent when it does not expire. */
  expiresAt?: string;
  /** Bluesky only: kept so a lost session can be started again. */
  appPassword?: string;
  did?: string;
  handle?: string;
  /** Instagram: the Facebook Page the account hangs off. */
  pageId?: string;
  /** LinkedIn: the kind of app the token came from. It decides how the token reads its member; absent means `profile`. */
  linkedinAccess?: LinkedInApp;
};

export type TargetKind = "profile" | "company_page" | "page" | "instagram" | "channel" | "account";

/** One thing the member may connect after signing in on the network. */
export type Target = {
  externalId: string;
  kind: TargetKind;
  name: string;
  handle: string | null;
  pictureUrl: string | null;
  scopes: string[];
  credentials: Credentials;
};

export type Fetch = typeof fetch;

export type ProviderContext = {
  settings: NetworkSettings;
  redirectUri: string;
  fetch: Fetch;
  now: () => Date;
};

/** Raised for any failed call to a network. The message is safe to show and to log. */
export class NetworkCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The network says the grant or token is gone: the member has to connect again. */
    readonly revoked: boolean,
  ) {
    super(message);
    this.name = "NetworkCallError";
  }
}

export type Grant = {
  credentials: Credentials;
  /** Permissions the network says were granted, when it says. */
  grantedScopes: string[] | null;
  /** Extra values the discovery step needs (for example a Threads user id). */
  extra?: Record<string, string>;
};

export type Provider = {
  id: NetworkId;
  /** Needed for publishing and metrics; a consent screen that leaves one out is refused. */
  requiredScopes(settings: NetworkSettings): string[];
  /** A person in the "Not set up" card and the permission list. */
  usesPkce: boolean;
  authorizeUrl(ctx: ProviderContext, input: { state: string; challenge: string | null }): string;
  exchange(ctx: ProviderContext, input: { code: string; verifier: string | null }): Promise<Grant>;
  discover(ctx: ProviderContext, grant: Grant): Promise<Target[]>;
  /** Null when the network has no refresh (page tokens that never expire). */
  refresh: ((ctx: ProviderContext, credentials: Credentials) => Promise<Credentials>) | null;
  /** Cheap authenticated call; throws NetworkCallError with `revoked` when access is gone. */
  check(ctx: ProviderContext, credentials: Credentials): Promise<void>;
  /** "revoked" or "unsupported" where the network has no way to do it. */
  revoke(ctx: ProviderContext, credentials: Credentials): Promise<"revoked" | "unsupported">;
  /** Seconds before expiry when the refresh job acts. */
  refreshWindowSeconds: number;
};

/** What the connect code needs from outside. Tests pass `fetch` and `now`. */
export type AccountDeps = {
  db: Db;
  box: SecretBox;
  settings: Record<NetworkId, NetworkSettings>;
  appUrl: string;
  mailer: Mailer;
  fetch?: Fetch;
  now?: () => Date;
};

export type AccountActor = {
  memberId: string | null;
  email: string | null;
  name: string | null;
  ip?: string | null;
};
