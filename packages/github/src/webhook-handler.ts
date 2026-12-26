import { checkConnection, getConnection, markConnectionLost } from "./connection";
import { now, type GithubDeps } from "./deps";
import { forgetInstallation, getInstallation, setSuspended } from "./installations";
import { GITHUB_MESSAGES as M } from "./messages";
import { verifyWebhookSignature } from "./webhook";

export type WebhookOutcome =
  | { status: 401; body: { error: "bad_signature" } }
  | { status: 400; body: { error: "bad_payload" } }
  | { status: 200; body: { ok: true; handled: string }; refresh: boolean };

type Payload = {
  action?: string;
  ref?: string;
  installation?: { id?: number; suspended_at?: string | null };
  repository?: { full_name?: string };
  repositories_removed?: { full_name?: string }[];
};

/**
 * One GitHub delivery. The signature is checked first, on the exact bytes received, and nothing else is read
 * until it passes. The App is public, so a valid signature says only that GitHub sent it, not that the account is ours:
 * events of an installation that no Owner approved are ignored. Returns whether the caller should refresh apps and
 * import posts (a push to the connected branch, or access that came back).
 */
export async function handleWebhook(
  deps: GithubDeps,
  delivery: { event: string | null; signature: string | null; rawBody: string },
): Promise<WebhookOutcome> {
  if (!verifyWebhookSignature(deps.config.webhookSecret, delivery.rawBody, delivery.signature))
    return { status: 401, body: { error: "bad_signature" } };
  let payload: Payload;
  try {
    payload = JSON.parse(delivery.rawBody) as Payload;
  } catch {
    return { status: 400, body: { error: "bad_payload" } };
  }
  if (!payload || typeof payload !== "object") return { status: 400, body: { error: "bad_payload" } };

  const done = (handled: string, refresh = false): WebhookOutcome => ({
    status: 200,
    body: { ok: true, handled },
    refresh,
  });
  if (delivery.event === "ping") return done("ping");
  const installation = await getInstallation(deps.db, String(payload.installation?.id ?? ""));
  if (installation?.status !== "approved") return done("installation not approved");

  const connection = await getConnection(deps.db);
  const connected = connection?.installationId === installation.installationId ? connection : null;
  const repository = connected ? `${connected.owner}/${connected.repo}` : null;

  switch (delivery.event) {
    case "installation":
      if (payload.action === "deleted") {
        await forgetInstallation(deps, installation);
        if (connected) await markConnectionLost(deps);
        return done("installation removed");
      }
      if (payload.action === "suspend") {
        const at = new Date(payload.installation?.suspended_at ?? now(deps));
        await setSuspended(deps, installation, Number.isNaN(at.getTime()) ? now(deps) : at);
        if (connected) await markConnectionLost(deps, M.suspendedReason(installation.accountLogin));
        return done("installation suspended");
      }
      if (payload.action === "unsuspend") {
        await setSuspended(deps, installation, null);
        if (connected?.status !== "disconnected") return done("installation unsuspended");
        const checked = await checkConnection(deps);
        return done("installation unsuspended", checked?.status === "connected");
      }
      return done("installation ignored");
    case "installation_repositories":
      if (
        connected &&
        payload.action === "removed" &&
        payload.repositories_removed?.some((r) => r.full_name === repository)
      ) {
        await markConnectionLost(deps);
        return done("repository removed");
      }
      return done("installation repositories ignored");
    case "push":
      if (
        connected &&
        payload.repository?.full_name === repository &&
        payload.ref === `refs/heads/${connected.branch}`
      )
        return done("push", true);
      return done("push ignored");
    default:
      return done("ignored");
  }
}
