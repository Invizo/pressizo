import { jsonResponse } from "@studio/core/auth/http";
import { readLimited } from "@studio/core/net/body";
import { syncRepository } from "@studio/github/import";
import { handleWebhook } from "@studio/github/webhook-handler";
import { githubDeps } from "../../../../lib/github";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 5 * 1024 * 1024;

/** Public: GitHub calls this. The X-Hub-Signature-256 check over the raw body is the guard. */
export async function POST(request: Request): Promise<Response> {
  const deps = await githubDeps();
  if (!deps) return jsonResponse(503, { error: "github_not_configured" });
  const bytes = await readLimited(request, MAX_BODY_BYTES);
  if (!bytes) return jsonResponse(413, { error: "too_large" });
  const rawBody = new TextDecoder().decode(bytes);
  const outcome = await handleWebhook(deps, {
    event: request.headers.get("x-github-event"),
    signature: request.headers.get("x-hub-signature-256"),
    rawBody,
  });
  if (outcome.status === 200 && outcome.refresh) await syncRepository(deps, null);
  return jsonResponse(outcome.status, outcome.body);
}
