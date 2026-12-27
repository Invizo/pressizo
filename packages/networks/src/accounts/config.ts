import type { Config } from "@studio/core/config";
import { withStoredCredentials } from "@studio/core/credentials/resolve";
import type { CredentialStore } from "@studio/core/credentials/store";
import { isPublicHttps } from "@studio/core/net/public-address";
import { MEDIA_LIMITS, NETWORK_IDS, NETWORK_NAMES, type NetworkId } from "../media-limits";
import type { LinkedInApp, SetupGroup, StoredValues } from "../setup-shapes";

/** Everything the connect flow needs from the environment, per network. */
export type NetworkSettings = {
  id: NetworkId;
  name: string;
  /** Where the client values come from: the server's environment, the encrypted setup, or nowhere. */
  source: "environment" | "stored" | "none";
  /** Names of the settings that are still empty. Empty means the network can be offered. */
  missing: string[];
  /** All setting names this network reads, shown in the "Not set up" card. */
  settingNames: string[];
  clientId: string;
  clientSecret: string;
  /** Browser-facing sign-in host. */
  authUrl: string;
  /** Server-side API host. */
  apiUrl: string;
  /** Second host some networks use (Google token endpoint, Threads token endpoint). */
  tokenUrl: string;
  graphVersion: string;
  linkedinVersion: string;
  /** What the LinkedIn developer app can do, which decides the permissions Connect asks for. */
  linkedinAccess: LinkedInApp;
  /** Whether posts may get a first comment here, which some networks need one more permission for. */
  comments: boolean;
};

/** Values saved through the setup pages, per group. Absent groups were never saved or cannot be read. */
export type StoredSettings = Partial<Record<SetupGroup, StoredValues>>;

const trim = (url: string) => url.replace(/\/+$/, "");
const accessOf = (value: string | undefined): LinkedInApp => (value === "pages" ? "pages" : "profile");

type Source = Pick<
  Config,
  | "X_CLIENT_ID"
  | "X_CLIENT_SECRET"
  | "X_API_URL"
  | "X_AUTH_URL"
  | "LINKEDIN_CLIENT_ID"
  | "LINKEDIN_CLIENT_SECRET"
  | "LINKEDIN_API_URL"
  | "LINKEDIN_AUTH_URL"
  | "LINKEDIN_VERSION"
  | "LINKEDIN_ACCESS"
  | "BLUESKY_SERVICE_URL"
  | "BLUESKY_ENABLED"
  | "META_APP_ID"
  | "META_APP_SECRET"
  | "META_GRAPH_URL"
  | "META_AUTH_URL"
  | "META_GRAPH_VERSION"
  | "THREADS_APP_ID"
  | "THREADS_APP_SECRET"
  | "THREADS_API_URL"
  | "THREADS_AUTH_URL"
  | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET"
  | "YOUTUBE_API_URL"
  | "GOOGLE_AUTH_URL"
  | "GOOGLE_TOKEN_URL"
> &
  Partial<Pick<Config, "FIRST_COMMENT_NETWORKS">>;

/** The setting names each network needs, for the Accounts page and docs. */
export const SETTING_NAMES: Record<NetworkId, string[]> = {
  x: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
  linkedin: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
  bluesky: [],
  facebook: ["META_APP_ID", "META_APP_SECRET"],
  instagram: ["META_APP_ID", "META_APP_SECRET"],
  threads: ["THREADS_APP_ID", "THREADS_APP_SECRET"],
  youtube: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
};

/** Networks where the permissions for posting also cover a comment under one's own post. */
const ASKS_NOTHING_FOR_COMMENTS: readonly NetworkId[] = ["x", "linkedin", "bluesky"];

/** The networks that can get a first comment in this Studio. */
export const commentNetworks = (settings: Record<NetworkId, NetworkSettings>): NetworkId[] =>
  NETWORK_IDS.filter((id) => settings[id].comments);

/** Per group: a complete environment pair wins, else a stored pair, else not set up. */
export function networkSettings(
  cfg: Source,
  stored: StoredSettings = {},
): Record<NetworkId, NetworkSettings> {
  const base = {
    graphVersion: cfg.META_GRAPH_VERSION,
    linkedinVersion: cfg.LINKEDIN_VERSION,
  };
  const make = (
    id: NetworkId,
    values: {
      clientId?: string | undefined;
      clientSecret?: string | undefined;
      authUrl: string;
      apiUrl: string;
      tokenUrl?: string;
    },
    group?: SetupGroup,
  ): NetworkSettings => {
    const names = SETTING_NAMES[id];
    const envComplete = Boolean(values.clientId && values.clientSecret);
    const saved = group ? stored[group] : undefined;
    const useStored = !envComplete && Boolean(saved?.clientId && saved?.clientSecret);
    const clientId = useStored ? saved!.clientId : (values.clientId ?? "");
    const clientSecret = useStored ? saved!.clientSecret : (values.clientSecret ?? "");
    const have = [clientId, clientSecret];
    const missing = names.filter((_, i) => !have[i]);
    return {
      id,
      name: NETWORK_NAMES[id],
      source: envComplete ? "environment" : useStored ? "stored" : "none",
      missing,
      settingNames: names,
      clientId,
      clientSecret,
      authUrl: trim(values.authUrl),
      apiUrl: trim(values.apiUrl),
      tokenUrl: trim(values.tokenUrl ?? values.apiUrl),
      ...base,
      linkedinAccess: accessOf(useStored ? saved!.access : cfg.LINKEDIN_ACCESS),
      comments: ASKS_NOTHING_FOR_COMMENTS.includes(id) || !!cfg.FIRST_COMMENT_NETWORKS?.some((n) => n === id),
    };
  };
  const meta = {
    clientId: cfg.META_APP_ID,
    clientSecret: cfg.META_APP_SECRET,
    authUrl: cfg.META_AUTH_URL,
    apiUrl: cfg.META_GRAPH_URL,
  };
  const bluesky = make("bluesky", { authUrl: cfg.BLUESKY_SERVICE_URL, apiUrl: cfg.BLUESKY_SERVICE_URL });
  if (!cfg.BLUESKY_ENABLED) bluesky.missing = ["BLUESKY_ENABLED"];
  bluesky.settingNames = ["BLUESKY_ENABLED"];
  return {
    x: make(
      "x",
      {
        clientId: cfg.X_CLIENT_ID,
        clientSecret: cfg.X_CLIENT_SECRET,
        authUrl: cfg.X_AUTH_URL,
        apiUrl: cfg.X_API_URL,
      },
      "x",
    ),
    linkedin: make(
      "linkedin",
      {
        clientId: cfg.LINKEDIN_CLIENT_ID,
        clientSecret: cfg.LINKEDIN_CLIENT_SECRET,
        authUrl: cfg.LINKEDIN_AUTH_URL,
        apiUrl: cfg.LINKEDIN_API_URL,
      },
      "linkedin",
    ),
    bluesky,
    facebook: make("facebook", meta, "meta"),
    instagram: make("instagram", meta, "meta"),
    threads: make(
      "threads",
      {
        clientId: cfg.THREADS_APP_ID,
        clientSecret: cfg.THREADS_APP_SECRET,
        authUrl: cfg.THREADS_AUTH_URL,
        apiUrl: cfg.THREADS_API_URL,
      },
      "threads",
    ),
    youtube: make(
      "youtube",
      {
        clientId: cfg.GOOGLE_CLIENT_ID,
        clientSecret: cfg.GOOGLE_CLIENT_SECRET,
        authUrl: cfg.GOOGLE_AUTH_URL,
        apiUrl: cfg.YOUTUBE_API_URL,
        tokenUrl: cfg.GOOGLE_TOKEN_URL,
      },
      "google",
    ),
  };
}

export const isNetworkId = (value: unknown): value is NetworkId =>
  typeof value === "string" && (NETWORK_IDS as readonly string[]).includes(value);

/**
 * The address each network must have registered as its redirect URL. Exact match, no wildcards.
 * X takes `http://127.0.0.1` but not `localhost` (docs.x.com/fundamentals/developer-apps), so a Studio that runs at
 * localhost registers 127.0.0.1 there and `callbackHop` brings the browser back.
 */
export function redirectUri(appUrl: string, network: NetworkId): string {
  const path = `/api/accounts/callback/${network}`;
  if (network !== "x" || new URL(appUrl).hostname !== "localhost") return `${trim(appUrl)}${path}`;
  const local = new URL(appUrl);
  local.hostname = "127.0.0.1";
  return `${trim(local.toString())}${path}`;
}

/**
 * Where to send a browser that came back at the registered address instead of the Studio's own one: the session cookie
 * belongs to the Studio's host. Null unless `host` is exactly the address registered for this network, so the callback
 * never forwards anywhere but the Studio itself.
 */
export function callbackHop(
  appUrl: string,
  network: NetworkId,
  host: string | null,
  query: URLSearchParams,
): string | null {
  const registered = new URL(redirectUri(appUrl, network));
  const own = new URL(appUrl);
  if (registered.host === own.host || host !== registered.host) return null;
  return `${own.origin}${registered.pathname}?${query}`;
}

/** One answer about a network: whether it works here, and why not or what to know. */
export type Reach = { ok: boolean; note: string | null };
export type NetworkReach = { connect: Reach; text: Reach; files: Reach };

/** Networks that fetch a post's files from an address, instead of receiving them from the Studio. */
const FETCHES_FILES: readonly NetworkId[] = ["instagram", "threads"];
const YES: Reach = { ok: true, note: null };

/** What a network lets this Studio do at the address it runs at and with the address its files have. */
export function networkReach(network: NetworkId, appUrl: string, filesUrl: string): NetworkReach {
  const own = new URL(appUrl);
  const name = NETWORK_NAMES[network];
  let connect = YES;
  if (network === "threads" && own.protocol !== "https:")
    connect = {
      ok: false,
      note: `Threads only accepts https addresses and never localhost, so it cannot be connected while the Studio runs at ${own.origin}. Set it up in the Studio at its public https address.`,
    };
  else if (network === "x" && own.protocol !== "https:" && own.hostname === "localhost")
    connect = {
      ok: true,
      note: "X does not accept localhost, so its return address says 127.0.0.1. After you sign in, the Studio brings you back to the address you use now.",
    };
  const text = MEDIA_LIMITS[network].requiresMedia
    ? {
        ok: false,
        note: `${name} takes no post without a ${MEDIA_LIMITS[network].image ? "picture or video" : "video"}.`,
      }
    : YES;
  const files =
    FETCHES_FILES.includes(network) && !isPublicHttps(filesUrl)
      ? {
          ok: false,
          note: `${name} fetches the files of a post from ${new URL(filesUrl).origin}, which it cannot reach. Give the file storage a public https address.`,
        }
      : YES;
  return { connect, text, files };
}

/** Like networkSettings, with each network's client values from the environment if complete, else from the encrypted store. */
export async function networkSettingsResolved(
  cfg: Config,
  store: Pick<CredentialStore, "get">,
): Promise<Record<NetworkId, NetworkSettings>> {
  return networkSettings(await withStoredCredentials(cfg, store));
}
