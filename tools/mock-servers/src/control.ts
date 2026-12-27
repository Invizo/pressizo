import { type Ctx, body, send } from "./http";
import {
  addInstallation,
  changeInstallation,
  configureWebhook,
  expireManifestCodes,
  externalCommit,
  listFiles,
  currentHead,
} from "./github/github";
import { HttpError } from "./http";
import { addPages } from "./networks/meta";
import { addFault, clearFaults, listFaults, listPosted, listRequests, resetAll } from "./state";
import { expireAccessTokens } from "./tokens";

/** Services a failure can be injected into. facebook and instagram are both "meta". */
export const FAULT_SERVICES = ["github", "x", "linkedin", "bluesky", "meta", "threads", "youtube"] as const;

function bad(message: string): never {
  throw new HttpError(400, { error: message });
}

/** Webhook target defaults come from env so compose can point pushes at the web app. */
function target(b: Record<string, any>) {
  const url = b.url ?? process.env.GITHUB_WEBHOOK_URL;
  const secret = b.secret ?? process.env.GITHUB_WEBHOOK_SECRET ?? "mock-webhook-secret";
  return url ? { url: String(url), secret: String(secret) } : null;
}

export async function controlHandler(ctx: Ctx): Promise<boolean> {
  const { method, path } = ctx;

  if (path === "/reset" && method === "POST") {
    resetAll();
    return send(ctx, 200, { ok: true });
  }

  if (path === "/faults" && method === "POST") {
    const b = body(ctx);
    if (!FAULT_SERVICES.includes(b.service)) bad(`service must be one of ${FAULT_SERVICES.join(", ")}`);
    const duplicate = b.duplicate === true;
    const status = Number(b.status);
    if (!Number.isInteger(status) || !((status >= 400 && status <= 599) || (duplicate && status === 0))) {
      bad(
        "status must be a whole number from 400 to 599 (or 0 with duplicate: true for the network's own duplicate status)",
      );
    }
    if (b.times !== undefined && b.times !== null && !(Number.isInteger(b.times) && b.times >= 1))
      bad("times must be a whole number of 1 or more, or null to fail until cleared");
    if (
      b.retryAfterSeconds !== undefined &&
      !(Number.isFinite(b.retryAfterSeconds) && b.retryAfterSeconds >= 0)
    )
      bad("retryAfterSeconds must be 0 or more");
    const fault = addFault({
      service: b.service,
      status,
      times: b.times,
      method: b.method,
      pathIncludes: b.pathIncludes,
      retryAfterSeconds: b.retryAfterSeconds,
      duplicate,
      body: b.body,
      headers: b.headers,
    });
    return send(ctx, 201, fault);
  }

  if (path === "/faults" && method === "GET") return send(ctx, 200, { faults: listFaults() });

  if (path === "/faults" && method === "DELETE") {
    return send(ctx, 200, { cleared: clearFaults({ service: ctx.query.get("service") ?? undefined }) });
  }

  const m = path.match(/^\/faults\/([\w-]+)$/);
  if (m && method === "DELETE") return send(ctx, 200, { cleared: clearFaults({ id: m[1] }) });

  if (path === "/posted" && method === "GET") {
    return send(ctx, 200, {
      posted: listPosted({
        service: ctx.query.get("service") ?? undefined,
        network: ctx.query.get("network") ?? undefined,
      }),
    });
  }

  if (path === "/requests" && method === "GET") {
    const limit = ctx.query.get("limit");
    return send(ctx, 200, {
      requests: listRequests({
        service: ctx.query.get("service") ?? undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    });
  }

  if (path === "/tokens/expire" && method === "POST") {
    const b = body(ctx);
    if (!FAULT_SERVICES.includes(b.service)) bad(`service must be one of ${FAULT_SERVICES.join(", ")}`);
    return send(ctx, 200, { expired: expireAccessTokens(b.service) });
  }

  if (path === "/meta/pages" && method === "POST") {
    const { names } = body(ctx);
    if (!Array.isArray(names) || names.some((name) => typeof name !== "string"))
      bad("names must be a list of texts");
    addPages(names);
    return send(ctx, 201, { ok: true });
  }

  if (path === "/github/manifest-codes/expire" && method === "POST") {
    return send(ctx, 200, { expired: expireManifestCodes() });
  }

  if (path === "/github/push" && method === "POST") {
    const b = body(ctx);
    const result = await externalCommit({
      files: b.files ?? {},
      message: b.message,
      branch: b.branch,
      author: b.author,
      repository: b.repository,
      webhook: b.url || b.secret ? target(b) : undefined,
    });
    return send(ctx, 200, result);
  }

  if (path === "/github/uninstall" && method === "POST") {
    const b = body(ctx);
    return send(ctx, 200, {
      ok: true,
      delivery: await changeInstallation("deleted", b.url || b.secret ? target(b) : undefined, b.id),
    });
  }

  if (path === "/github/suspend" && method === "POST") {
    const b = body(ctx);
    const action = b.suspended === false ? "unsuspend" : "suspend";
    return send(ctx, 200, {
      ok: true,
      delivery: await changeInstallation(action, b.url || b.secret ? target(b) : undefined, b.id),
    });
  }

  if (path === "/github/installations" && method === "POST") {
    const b = body(ctx);
    if (!Number.isInteger(b.id) || b.id < 1) bad("id must be a whole number of 1 or more");
    if (typeof b.login !== "string" || !b.login) bad("login is required");
    if (b.type !== undefined && !["Organization", "User"].includes(b.type))
      bad("type must be Organization or User");
    addInstallation({
      id: b.id,
      login: b.login,
      type: b.type,
      repositories: b.repositories,
      userAccess: b.userAccess,
    });
    return send(ctx, 201, { ok: true });
  }

  if (path === "/github/webhook-config" && method === "POST") {
    const b = body(ctx);
    configureWebhook(b.url === null ? null : target(b));
    return send(ctx, 200, { ok: true });
  }

  if (path === "/github/files" && method === "GET") {
    const branch = ctx.query.get("branch") ?? undefined;
    const repository = ctx.query.get("repository") ?? undefined;
    return send(ctx, 200, {
      head: currentHead(branch, repository),
      files: listFiles(branch, repository),
    });
  }

  return false;
}
