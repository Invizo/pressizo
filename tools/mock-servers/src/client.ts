import type { Fault, FaultInput, LoggedRequest, PostedItem } from "./state";

/**
 * Typed client for the control endpoint. Tests in other groups use it:
 *
 *   const control = mockControl(process.env.MOCKS_URL ?? "http://localhost:4010");
 *   await control.reset();
 *   await control.fail({ service: "x", status: 429, retryAfterSeconds: 60 });
 *   ... run the code under test ...
 *   expect(await control.posted({ service: "x" })).toHaveLength(0);
 */
export function mockControl(baseUrl: string) {
  const root = baseUrl.replace(/\/$/, "");
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${root}/control${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as T & { error?: string };
    if (!res.ok)
      throw new Error(`mock control ${method} ${path} failed (${res.status}): ${json.error ?? "unknown"}`);
    return json;
  }
  const qs = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined) p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  return {
    reset: () => call<{ ok: true }>("POST", "/reset"),
    /** Makes the next matching request(s) fail with the network's own error shape. */
    fail: (fault: FaultInput) => call<Fault>("POST", "/faults", fault),
    faults: async () => (await call<{ faults: Fault[] }>("GET", "/faults")).faults,
    clearFault: (id: string) => call<{ cleared: number }>("DELETE", `/faults/${id}`),
    clearFaults: (service?: string) => call<{ cleared: number }>("DELETE", `/faults${qs({ service })}`),
    /** What the mock networks accepted as published posts. */
    posted: async (filter: { service?: string; network?: string } = {}) =>
      (await call<{ posted: PostedItem[] }>("GET", `/posted${qs(filter)}`)).posted,
    requests: async (filter: { service?: string; limit?: number } = {}) =>
      (await call<{ requests: LoggedRequest[] }>("GET", `/requests${qs(filter)}`)).requests,
    expireTokens: (service: string) => call<{ expired: number }>("POST", "/tokens/expire", { service }),
    /** The person signing in to Facebook manages these Pages too, until the next reset. */
    facebookPages: (names: string[]) => call<{ ok: true }>("POST", "/meta/pages", { names }),
    /** Someone else commits on the mock GitHub; sends a signed push webhook when a target is set. */
    githubPush: (opts: {
      files: Record<string, string | null>;
      message?: string;
      branch?: string;
      url?: string;
      secret?: string;
    }) => call<{ commit: string; before: string }>("POST", "/github/push", opts),
    githubUninstall: (opts: { url?: string; secret?: string; id?: number } = {}) =>
      call<{ ok: true }>("POST", "/github/uninstall", opts),
    /** Suspends (or with `suspended: false` unsuspends) an installation and sends GitHub's event for it. */
    githubSuspend: (opts: { url?: string; secret?: string; id?: number; suspended?: boolean } = {}) =>
      call<{ ok: true }>("POST", "/github/suspend", opts),
    /** Another account installs the App. The install page returns with this one from now on. */
    githubInstallation: (opts: {
      id: number;
      login: string;
      type?: "Organization" | "User";
      repositories?: string[];
      userAccess?: boolean;
    }) => call<{ ok: true }>("POST", "/github/installations", opts),
    /** Ages every pending App manifest code past GitHub's one hour limit. */
    githubExpireManifestCodes: () => call<{ expired: number }>("POST", "/github/manifest-codes/expire"),
    githubWebhook: (opts: { url: string | null; secret?: string }) =>
      call<{ ok: true }>("POST", "/github/webhook-config", opts),
    githubFiles: (branch?: string) =>
      call<{ head: string; files: Record<string, string> }>("GET", `/github/files${qs({ branch })}`),
  };
}
