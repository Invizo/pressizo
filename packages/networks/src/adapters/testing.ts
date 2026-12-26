/** Test helpers for the adapter contract tests: the in-process mock networks and a connected account per network. */
import { createHash } from "node:crypto";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { networkSettings } from "../accounts/config";
import { CLIENT_SETTINGS } from "../accounts/testing-settings";
import { blueskySignIn, PROVIDERS } from "../accounts/providers";
import type { Credentials } from "../accounts/types";
import type { NetworkId } from "../media-limits";
import { adapterFor } from "./index";
import type { AdapterDeps, AdapterTarget, NetworkAdapter, PostMedia } from "./types";

export const REDIRECT = "http://localhost:3000/api/accounts/callback";

export async function startAdapterMock() {
  const mock = await startMockServer({ port: 0 });
  const base = mock.url;
  const control = mockControl(base);
  const settings = networkSettings({
    ...CLIENT_SETTINGS,
    X_API_URL: `${base}/x`,
    X_AUTH_URL: `${base}/x-auth`,
    LINKEDIN_API_URL: `${base}/linkedin`,
    LINKEDIN_AUTH_URL: `${base}/linkedin-auth`,
    LINKEDIN_VERSION: "202611",
    LINKEDIN_ACCESS: "pages" as const,
    BLUESKY_SERVICE_URL: `${base}/bluesky`,
    BLUESKY_ENABLED: true,
    META_GRAPH_URL: `${base}/meta`,
    META_AUTH_URL: `${base}/meta-auth`,
    META_GRAPH_VERSION: "v27.0",
    THREADS_API_URL: `${base}/threads`,
    THREADS_AUTH_URL: `${base}/threads-auth`,
    YOUTUBE_API_URL: `${base}/youtube`,
    GOOGLE_AUTH_URL: `${base}/google-auth`,
    GOOGLE_TOKEN_URL: `${base}/google`,
  });
  return { mock, base, control, settings };
}
export type AdapterMock = Awaited<ReturnType<typeof startAdapterMock>>;

export const instantSleep = async () => {};

export function depsFor(m: AdapterMock, network: NetworkId, over: Partial<AdapterDeps> = {}): AdapterDeps {
  return { settings: m.settings[network], sleep: instantSleep, ...over };
}

export type Connected = {
  adapter: NetworkAdapter;
  credentials: Credentials;
  target: AdapterTarget;
  deps: AdapterDeps;
};

/** Signs in on the mock the way a member would, and returns the adapter with its credentials and first target. */
export async function connectAdapter(
  m: AdapterMock,
  network: NetworkId,
  over: Partial<AdapterDeps> = {},
): Promise<Connected> {
  const deps = depsFor(m, network, over);
  const adapter = adapterFor(network, deps);
  let credentials: Credentials;
  let target: AdapterTarget;
  if (network === "bluesky") {
    const t = await blueskySignIn(
      { settings: deps.settings, redirectUri: "", fetch, now: () => new Date() },
      "studio-mock.bsky.social",
      "app-pass-word-test",
    );
    credentials = t.credentials;
    target = { externalId: t.externalId, kind: t.kind };
  } else {
    const verifier = "v".repeat(60);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const usesPkce = PROVIDERS[network].usesPkce;
    const url = adapter.authorizeUrl({
      state: "state-1",
      pkce: usesPkce ? { challenge } : null,
      redirectUri: `${REDIRECT}/${network}`,
    })!;
    const res = await fetch(url, { redirect: "manual" });
    const code = new URL(res.headers.get("location")!).searchParams.get("code")!;
    credentials = await adapter.exchangeCode({
      code,
      verifier: usesPkce ? verifier : null,
      redirectUri: `${REDIRECT}/${network}`,
    });
    const targets = await adapter.listTargets(credentials);
    const first = targets[0]!;
    credentials = first.credentials;
    target = { externalId: first.externalId, kind: first.kind };
  }
  return { adapter, credentials, target, deps };
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export const imageMedia = (
  name = "photo.jpg",
  mimeType = "image/jpeg",
  alt: string | null = "A test picture",
): PostMedia => ({
  kind: "image",
  mimeType,
  fileName: name,
  sizeBytes: PNG_1X1.length,
  altText: alt,
  read: async () => new Uint8Array(PNG_1X1),
  publicUrl: async () => `https://media.example.com/signed/${name}?sig=test`,
});

export const videoMedia = (name = "clip.mp4", bytes = 20_000): PostMedia => ({
  kind: "video",
  mimeType: "video/mp4",
  fileName: name,
  sizeBytes: bytes,
  altText: null,
  read: async () => new Uint8Array(bytes).fill(7),
  publicUrl: async () => `https://media.example.com/signed/${name}?sig=test`,
});
