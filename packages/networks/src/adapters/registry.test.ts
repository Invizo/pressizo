import { describe, expect, it } from "vitest";
import { NETWORK_IDS } from "../media-limits";
import { networkSettings } from "../accounts/config";
import { CLIENT_SETTINGS } from "../accounts/testing-settings";
import { adapterFor, limitsFor, registeredNetworks } from "./index";

const settings = networkSettings({
  ...CLIENT_SETTINGS,
  X_API_URL: "http://mock.invalid/x",
  X_AUTH_URL: "http://mock.invalid/x-auth",
  LINKEDIN_API_URL: "http://mock.invalid/linkedin",
  LINKEDIN_AUTH_URL: "http://mock.invalid/linkedin-auth",
  LINKEDIN_VERSION: "202611",
  LINKEDIN_ACCESS: "pages" as const,
  BLUESKY_SERVICE_URL: "http://mock.invalid/bluesky",
  BLUESKY_ENABLED: true,
  META_GRAPH_URL: "http://mock.invalid/meta",
  META_AUTH_URL: "http://mock.invalid/meta-auth",
  META_GRAPH_VERSION: "v27.0",
  THREADS_API_URL: "http://mock.invalid/threads",
  THREADS_AUTH_URL: "http://mock.invalid/threads-auth",
  YOUTUBE_API_URL: "http://mock.invalid/youtube",
  GOOGLE_AUTH_URL: "http://mock.invalid/google-auth",
  GOOGLE_TOKEN_URL: "http://mock.invalid/google",
});

describe("adapter registry", () => {
  it("has one adapter for every network, each exposing the shared limits", () => {
    expect(registeredNetworks().sort()).toEqual([...NETWORK_IDS].sort());
    for (const id of NETWORK_IDS) {
      const adapter = adapterFor(id, { settings: settings[id] });
      expect(adapter.network).toBe(id);
      expect(adapter.limits).toBe(limitsFor(id));
      for (const method of [
        "authorizeUrl",
        "exchangeCode",
        "refresh",
        "listTargets",
        "publish",
        "findRecent",
        "metrics",
        "followers",
        "revoke",
      ] as const) {
        expect(typeof adapter[method]).toBe("function");
      }
    }
  });
});
