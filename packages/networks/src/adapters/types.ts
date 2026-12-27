import type { NetworkId, NetworkMediaLimits } from "../media-limits";
import type { Credentials, Fetch, Target } from "../accounts/types";
import type { NetworkSettings } from "../accounts/config";

export type { Credentials, Target };

/** What the composer and the checks read for one network. */
export type NetworkLimits = {
  text: {
    max: number;
    /** Length as this network counts it. `link` is the post's link, which some networks count specially. */
    count(text: string, link?: string | null): number;
    /** For people: "280 characters (links count 23)". */
    note: string;
  };
  /** YouTube. */
  title?: { max: number };
  description?: { max: number };
  media: NetworkMediaLimits;
  /** The first comment under a post. */
  comment: { max: number; count(text: string): number };
};

export type PostMedia = {
  kind: "image" | "video";
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  altText?: string | null;
  /** File bytes, read when the adapter needs them (X, LinkedIn, Bluesky, Facebook, YouTube). */
  read(): Promise<Uint8Array>;
  /** Signed public address valid for the call (Instagram, Threads). */
  publicUrl?(): Promise<string>;
};

export type PostLink = { url: string; title?: string | null; description?: string | null };

export type PublishInput = {
  text: string;
  link?: PostLink | null;
  media: PostMedia[];
  /** YouTube title (100) and privacy. */
  title?: string;
  privacy?: "public" | "unlisted" | "private";
  /** Instagram: publish a single video as a Reel. Default true for video. */
  asReel?: boolean;
};

export type PublishResult = { remoteId: string; url: string | null };

export type RemotePost = { remoteId: string; url: string | null; text: string; createdAt: string };

/** A network's own metric names and values, never mapped to a common set. */
export type MetricSnapshot = {
  remoteId: string;
  metrics: Record<string, number>;
  /** The network answered but does not provide numbers for this post. */
  unavailable?: string;
};

export type Pkce = { challenge: string | null };

export interface NetworkAdapter {
  network: NetworkId;
  limits: NetworkLimits;
  /** null for Bluesky (app password). */
  authorizeUrl(input: { state: string; pkce: Pkce | null; redirectUri: string }): string | null;
  exchangeCode(input: { code: string; verifier: string | null; redirectUri: string }): Promise<Credentials>;
  refresh(credentials: Credentials): Promise<Credentials>;
  listTargets(credentials: Credentials): Promise<Target[]>;
  /** Sends the post. `idempotencyKey` is the delivery's attempt id. Throws NetworkError classes. */
  publish(
    credentials: Credentials,
    target: AdapterTarget,
    post: PublishInput,
    idempotencyKey: string,
  ): Promise<PublishResult>;
  /**
   * Adds a comment by the same account under a post it made, and returns the comment's id. Throws NetworkError classes.
   * Whether the Studio may do so on a network is decided by `commentNetworks` in accounts/config.ts.
   */
  comment(
    credentials: Credentials,
    target: AdapterTarget,
    remoteId: string,
    text: string,
    idempotencyKey: string,
  ): Promise<string>;
  /** Sending the same comment twice with one key adds it once, so an unknown outcome may simply be sent again. */
  commentRepeatable: boolean;
  /** Posts made since `since`, used to find out whether a crashed send went through. */
  findRecent(credentials: Credentials, target: AdapterTarget, since: Date): Promise<RemotePost[]>;
  metrics(credentials: Credentials, target: AdapterTarget, remoteIds: string[]): Promise<MetricSnapshot[]>;
  followers(credentials: Credentials, target: AdapterTarget): Promise<number | null>;
  revoke(credentials: Credentials): Promise<"revoked" | "unsupported">;
  /**
   * Deletes a post this adapter made. Only the live smoke test uses it, to clean up after itself.
   * Absent where the network's API cannot delete (Instagram).
   */
  remove?(credentials: Credentials, target: AdapterTarget, remoteId: string): Promise<void>;
}

/** The connected account the adapter acts on. */
export type AdapterTarget = { externalId: string; kind?: string; handle?: string | null };

/** Everything an adapter needs from outside; nothing is read from the environment. */
export type AdapterDeps = {
  settings: NetworkSettings;
  fetch?: Fetch;
  now?: () => Date;
  /** Used between status polls (Instagram, Threads, X video, LinkedIn video). Tests pass an instant one. */
  sleep?: (ms: number) => Promise<void>;
  /** Public address of this Studio, for the redirect address. Optional; callers pass redirectUri explicitly. */
};
