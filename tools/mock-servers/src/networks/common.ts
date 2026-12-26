import { createHash } from "node:crypto";
import { type Ctx, redirect } from "../http";
import { fail } from "../errors";
import { issueCode } from "../tokens";

/** Stable pseudo numbers so metrics do not change between reads of the same post. */
export function seeded(seed: string, mod: number): number {
  return createHash("sha1").update(seed).digest().readUInt32BE(0) % mod;
}

export function counter(start: bigint) {
  let n = start;
  const reset = () => {
    n = start;
  };
  return { next: () => String(++n), reset };
}

export interface ConsentOptions {
  service: string;
  required: string[];
  /** Error the network sends back when the person cancels. */
  denied: { error: string; description: string };
  extra?: (q: URLSearchParams) => Record<string, unknown>;
  /** The error the network sends back when it will not even show its consent page. */
  refuse?: (q: URLSearchParams) => { error: string; description: string } | null;
}

/**
 * The network's consent page. The mock approves at once and redirects back with a code and the
 * caller's state; add mock_outcome=denied to the URL to simulate pressing Cancel.
 */
export function consentRedirect(ctx: Ctx, opts: ConsentOptions): true {
  const q = ctx.query;
  for (const name of opts.required) {
    if (!q.get(name)) fail(opts.service, 400, { message: `Missing required parameter: ${name}` });
  }
  const redirectUri = q.get("redirect_uri")!;
  let target: URL;
  try {
    target = new URL(redirectUri);
  } catch {
    return fail(opts.service, 400, { message: "redirect_uri is not a valid URL" });
  }
  const state = q.get("state");
  const refusal = opts.refuse?.(q) ?? (q.get("mock_outcome") === "denied" ? opts.denied : null);
  if (refusal) {
    target.searchParams.set("error", refusal.error);
    target.searchParams.set("error_description", refusal.description);
  } else {
    target.searchParams.set(
      "code",
      issueCode(opts.service, {
        redirect_uri: redirectUri,
        scope: q.get("scope") ?? "",
        client_id: q.get("client_id"),
        ...(opts.extra?.(q) ?? {}),
      }),
    );
  }
  if (state) target.searchParams.set("state", state);
  return redirect(ctx, target.toString());
}
