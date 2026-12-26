// Fails any test request that would reach GitHub, a real social network or a real AI provider.
// Tests must use the mock servers. See specs/github-sync "Tests never write to the real site".
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { beforeAll } from "vitest";

export const BLOCKED_HOSTS = [
  "github.com",
  "api.github.com",
  "x.com",
  "api.x.com",
  "api.twitter.com",
  "upload.twitter.com",
  "linkedin.com",
  "api.linkedin.com",
  "www.linkedin.com",
  "bsky.social",
  "bsky.app",
  "public.api.bsky.app",
  "facebook.com",
  "graph.facebook.com",
  "www.facebook.com",
  "instagram.com",
  "graph.instagram.com",
  "threads.net",
  "graph.threads.net",
  "threads.com",
  "graph.threads.com",
  "googleapis.com",
  "www.googleapis.com",
  "oauth2.googleapis.com",
  "accounts.google.com",
  "youtube.googleapis.com",
  "youtube.com",
  "bsky.network",
  "githubusercontent.com",
  "licdn.com",
  "twimg.com",
  "fbcdn.net",
  "cdninstagram.com",
  "ytimg.com",
  "api.cloudflare.com",
  "api.openai.com",
  "api.anthropic.com",
  "api.deepseek.com",
  "api.z.ai",
  "api.commandcode.ai",
  "openrouter.ai",
];

export function isBlockedUrl(input: string | URL): boolean {
  const host = new URL(input.toString()).hostname.toLowerCase();
  return BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function assertAllowed(input: string | URL): void {
  if (isBlockedUrl(input)) {
    throw new Error(
      `Test network guard: request to ${new URL(input.toString()).hostname} is not allowed in tests`,
    );
  }
}

/** The host a node:http(s) request is aimed at, from any of its call shapes. */
function hostOf(args: unknown[], protocol: string): string | null {
  const first = args[0];
  try {
    if (typeof first === "string") return new URL(first).hostname;
    if (first instanceof URL) return first.hostname;
    const options = (
      typeof args[1] === "object" && args[1] !== null && !(first && typeof first === "object")
        ? args[1]
        : first
    ) as { hostname?: string; host?: string } | undefined;
    const host = options?.hostname ?? options?.host;
    return host ? new URL(`${protocol}//${host}`).hostname : null;
  } catch {
    return null;
  }
}

const realFetch = globalThis.fetch;
const GUARDED = Symbol.for("studio.networkGuardInstalled");

export function installNetworkGuard(): void {
  const g = globalThis as Record<symbol, unknown>;
  if (g[GUARDED]) return;
  g[GUARDED] = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" || input instanceof URL ? input : input.url;
    assertAllowed(url);
    return realFetch(input, init);
  }) as typeof fetch;
  for (const [mod, protocol] of [
    [http, "http:"],
    [https, "https:"],
  ] as const) {
    for (const name of ["request", "get"] as const) {
      const real = mod[name] as (...a: unknown[]) => unknown;
      (mod as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
        const host = hostOf(args, protocol);
        if (host) assertAllowed(`${protocol}//${host}/`);
        return real.apply(mod, args);
      };
    }
  }
  syncBuiltinESMExports();
}

beforeAll(installNetworkGuard);
