/**
 * The live smoke test: for each network whose LIVE_<NETWORK>_* variables are all set, post a clearly marked
 * test post to the test account, read it back, delete it and read again. Networks without variables are
 * skipped and the names they need are printed. Nothing here runs under vitest, so the network guard that
 * protects every other test stays on.
 */
import { readFile } from "node:fs/promises";
import { networkSettings } from "../accounts/config";
import { blueskySignIn } from "../accounts/providers";
import type { Credentials } from "../accounts/types";
import { NETWORK_IDS, NETWORK_NAMES, type NetworkId } from "../media-limits";
import { adapterFor } from "./index";
import type { AdapterDeps, AdapterTarget, PostMedia, PublishInput } from "./types";

type Env = Record<string, string | undefined>;

export type LiveSpec = {
  /** Variables that must all be set to run this network. */
  required: string[];
  /** Short words for what each does, shown with the names. */
  note: string;
  /** Instagram cannot delete through its API, so no post is made. */
  readOnly?: boolean;
};

export const LIVE_SPECS: Record<NetworkId, LiveSpec> = {
  x: {
    required: ["LIVE_X_ACCESS_TOKEN", "LIVE_X_USER_ID"],
    note: "an OAuth 2.0 user token with tweet.write for a test account, and that account's numeric id",
  },
  linkedin: {
    required: ["LIVE_LINKEDIN_ACCESS_TOKEN", "LIVE_LINKEDIN_AUTHOR_URN"],
    note: "a token with w_member_social and the author urn (urn:li:person:...) of a test member",
  },
  bluesky: {
    required: ["LIVE_BLUESKY_HANDLE", "LIVE_BLUESKY_APP_PASSWORD"],
    note: "the handle of a test account and an app password for it",
  },
  facebook: {
    required: ["LIVE_FACEBOOK_PAGE_ID", "LIVE_FACEBOOK_PAGE_TOKEN"],
    note: "a test Page id and its Page access token",
  },
  instagram: {
    required: ["LIVE_INSTAGRAM_ACCOUNT_ID", "LIVE_INSTAGRAM_PAGE_TOKEN"],
    note: "a test Instagram professional account id and the Page token it is linked through (read only: Instagram's API cannot delete a post)",
    readOnly: true,
  },
  threads: {
    required: ["LIVE_THREADS_USER_ID", "LIVE_THREADS_ACCESS_TOKEN"],
    note: "a test Threads user id and a token with threads_content_publish",
  },
  youtube: {
    required: ["LIVE_YOUTUBE_CHANNEL_ID", "LIVE_YOUTUBE_ACCESS_TOKEN", "LIVE_YOUTUBE_VIDEO_FILE"],
    note: "a test channel id, a token with youtube.upload and a path to a small MP4 to upload as a private video",
  },
};

export type LiveOutcome =
  | { network: NetworkId; status: "skipped"; reason: string; missing: string[] }
  | { network: NetworkId; status: "passed"; steps: string[] }
  | { network: NetworkId; status: "failed"; steps: string[]; error: string };

const REAL_HOSTS = {
  X_API_URL: "https://api.x.com",
  X_AUTH_URL: "https://x.com",
  LINKEDIN_API_URL: "https://api.linkedin.com",
  LINKEDIN_AUTH_URL: "https://www.linkedin.com",
  BLUESKY_SERVICE_URL: "https://bsky.social",
  META_GRAPH_URL: "https://graph.facebook.com",
  META_AUTH_URL: "https://www.facebook.com",
  THREADS_API_URL: "https://graph.threads.com",
  THREADS_AUTH_URL: "https://threads.com",
  YOUTUBE_API_URL: "https://www.googleapis.com",
  GOOGLE_AUTH_URL: "https://accounts.google.com",
  GOOGLE_TOKEN_URL: "https://oauth2.googleapis.com",
};

/** Real hosts, or the address in LIVE_<NETWORK>_API_URL (the tests point it at the mock). */
function settingsFor(env: Env) {
  const over = (network: string, fallback: string) => env[`LIVE_${network}_API_URL`] ?? fallback;
  return networkSettings({
    X_CLIENT_ID: undefined,
    X_CLIENT_SECRET: undefined,
    X_API_URL: over("X", REAL_HOSTS.X_API_URL),
    X_AUTH_URL: REAL_HOSTS.X_AUTH_URL,
    LINKEDIN_CLIENT_ID: undefined,
    LINKEDIN_CLIENT_SECRET: undefined,
    LINKEDIN_API_URL: over("LINKEDIN", REAL_HOSTS.LINKEDIN_API_URL),
    LINKEDIN_AUTH_URL: REAL_HOSTS.LINKEDIN_AUTH_URL,
    LINKEDIN_VERSION: env.LIVE_LINKEDIN_VERSION ?? "202611",
    LINKEDIN_ACCESS: "profile",
    BLUESKY_SERVICE_URL: over("BLUESKY", REAL_HOSTS.BLUESKY_SERVICE_URL),
    BLUESKY_ENABLED: true,
    META_APP_ID: undefined,
    META_APP_SECRET: undefined,
    META_GRAPH_URL: over("FACEBOOK", over("INSTAGRAM", REAL_HOSTS.META_GRAPH_URL)),
    META_AUTH_URL: REAL_HOSTS.META_AUTH_URL,
    META_GRAPH_VERSION: env.LIVE_META_GRAPH_VERSION ?? "v27.0",
    THREADS_APP_ID: undefined,
    THREADS_APP_SECRET: undefined,
    THREADS_API_URL: over("THREADS", REAL_HOSTS.THREADS_API_URL),
    THREADS_AUTH_URL: REAL_HOSTS.THREADS_AUTH_URL,
    GOOGLE_CLIENT_ID: undefined,
    GOOGLE_CLIENT_SECRET: undefined,
    YOUTUBE_API_URL: over("YOUTUBE", REAL_HOSTS.YOUTUBE_API_URL),
    GOOGLE_AUTH_URL: REAL_HOSTS.GOOGLE_AUTH_URL,
    GOOGLE_TOKEN_URL: REAL_HOSTS.GOOGLE_TOKEN_URL,
  });
}

/** Which networks would run and which would be skipped, and why. */
export function planLive(env: Env): LiveOutcome[] {
  return NETWORK_IDS.map((network): LiveOutcome => {
    const spec = LIVE_SPECS[network];
    const missing = spec.required.filter((name) => !env[name]);
    const anySet =
      spec.required.some((name) => env[name]) ||
      Object.keys(env).some(
        (k) => k.startsWith(`LIVE_${network.toUpperCase()}_`) && !k.endsWith("_API_URL") && env[k],
      );
    if (missing.length === 0) return { network, status: "passed", steps: [] };
    return {
      network,
      status: "skipped",
      missing,
      reason: anySet
        ? `skipped: ${NETWORK_NAMES[network]} is only partly set up, missing ${missing.join(", ")}`
        : `skipped: set ${spec.required.join(", ")} to run (${spec.note})`,
    };
  });
}

async function credentialsFor(
  network: NetworkId,
  env: Env,
  deps: AdapterDeps,
): Promise<{ credentials: Credentials; target: AdapterTarget }> {
  switch (network) {
    case "x":
      return {
        credentials: { accessToken: env.LIVE_X_ACCESS_TOKEN! },
        target: { externalId: env.LIVE_X_USER_ID!, handle: env.LIVE_X_HANDLE ?? null },
      };
    case "linkedin":
      return {
        credentials: { accessToken: env.LIVE_LINKEDIN_ACCESS_TOKEN! },
        target: { externalId: env.LIVE_LINKEDIN_AUTHOR_URN! },
      };
    case "bluesky": {
      const t = await blueskySignIn(
        { settings: deps.settings, redirectUri: "", fetch: deps.fetch ?? fetch, now: () => new Date() },
        env.LIVE_BLUESKY_HANDLE!,
        env.LIVE_BLUESKY_APP_PASSWORD!,
      );
      return { credentials: t.credentials, target: { externalId: t.externalId } };
    }
    case "facebook":
      return {
        credentials: { accessToken: env.LIVE_FACEBOOK_PAGE_TOKEN!, pageId: env.LIVE_FACEBOOK_PAGE_ID! },
        target: { externalId: env.LIVE_FACEBOOK_PAGE_ID! },
      };
    case "instagram":
      return {
        credentials: { accessToken: env.LIVE_INSTAGRAM_PAGE_TOKEN! },
        target: { externalId: env.LIVE_INSTAGRAM_ACCOUNT_ID! },
      };
    case "threads":
      return {
        credentials: { accessToken: env.LIVE_THREADS_ACCESS_TOKEN! },
        target: { externalId: env.LIVE_THREADS_USER_ID! },
      };
    case "youtube":
      return {
        credentials: { accessToken: env.LIVE_YOUTUBE_ACCESS_TOKEN! },
        target: { externalId: env.LIVE_YOUTUBE_CHANNEL_ID! },
      };
  }
}

async function fileMedia(path: string): Promise<PostMedia> {
  const bytes = new Uint8Array(await readFile(path));
  return {
    kind: "video",
    mimeType: "video/mp4",
    fileName: "studio-live-smoke.mp4",
    sizeBytes: bytes.length,
    read: async () => bytes,
  };
}

/** Runs the smoke test for every configured network. `deps` lets the tests supply fetch, clock and sleep. */
export async function runLive(env: Env, deps: Partial<AdapterDeps> = {}): Promise<LiveOutcome[]> {
  const settings = settingsFor(env);
  const outcomes: LiveOutcome[] = [];
  for (const plan of planLive(env)) {
    if (plan.status === "skipped") {
      outcomes.push(plan);
      continue;
    }
    const network = plan.network;
    const steps: string[] = [];
    try {
      const adapterDeps: AdapterDeps = { settings: settings[network], ...deps };
      const adapter = adapterFor(network, adapterDeps);
      const { credentials, target } = await credentialsFor(network, env, adapterDeps);
      const since = new Date(Date.now() - 5000);
      if (LIVE_SPECS[network].readOnly) {
        await adapter.findRecent(credentials, target, since);
        steps.push("read recent posts");
        const followers = await adapter.followers(credentials, target);
        steps.push(`read followers (${followers ?? "not provided"})`);
        steps.push("no post made: this network's API cannot delete one");
        outcomes.push({ network, status: "passed", steps });
        continue;
      }
      const post: PublishInput = {
        text: `Pressizo live smoke test ${new Date().toISOString()}. This post is deleted right away.`,
        media: network === "youtube" ? [await fileMedia(env.LIVE_YOUTUBE_VIDEO_FILE!)] : [],
        title: network === "youtube" ? "Pressizo live smoke test" : undefined,
        privacy: "private",
      };
      const made = await adapter.publish(credentials, target, post, `live-smoke-${Date.now()}`);
      steps.push(`posted ${made.remoteId}`);
      // Delete even when reading back fails, so a test post is never left on the account.
      let readError: Error | null = null;
      try {
        const found = await adapter.findRecent(credentials, target, since);
        if (!found.some((p) => p.remoteId === made.remoteId))
          throw new Error("the post was not found when read back");
        steps.push("read it back");
      } catch (error) {
        readError = error instanceof Error ? error : new Error(String(error));
      }
      if (!adapter.remove)
        throw new Error(`${NETWORK_NAMES[network]} cannot delete; remove ${made.remoteId} by hand`);
      await adapter.remove(credentials, target, made.remoteId);
      steps.push("deleted it");
      if (readError) throw readError;
      outcomes.push({ network, status: "passed", steps });
    } catch (error) {
      outcomes.push({
        network,
        status: "failed",
        steps,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return outcomes;
}

export function formatLive(outcomes: LiveOutcome[]): string {
  const lines = outcomes.map((o) =>
    o.status === "skipped"
      ? `${o.network}: ${o.reason}`
      : o.status === "passed"
        ? `${o.network}: passed (${o.steps.join(", ")})`
        : `${o.network}: FAILED after ${o.steps.length ? o.steps.join(", ") : "no steps"}: ${o.error}`,
  );
  const ran = outcomes.filter((o) => o.status !== "skipped").length;
  lines.push(
    ran === 0
      ? "live smoke: skipped for all networks (no LIVE_* variables set)"
      : `live smoke: ${ran} network(s) run, ${outcomes.filter((o) => o.status === "failed").length} failed`,
  );
  return lines.join("\n");
}
