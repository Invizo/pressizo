import type { IncomingMessage, ServerResponse } from "node:http";
import { type Ctx, HttpError, readRaw, send } from "./http";
import { findFault, logRequest } from "./state";
import { faultResponse } from "./errors";

export type Handler = (ctx: Ctx) => Promise<boolean> | boolean;

interface Registration {
  handler: Handler;
  service: string;
}

/** Each fake service registers under its own prefix, for example /github or /x. */
const services = new Map<string, Registration>();

export function registerService(prefix: string, handler: Handler, service = prefix): void {
  services.set(prefix, { handler, service });
}

export { sendJson } from "./http";

export function originOf(req: IncomingMessage): string {
  return `http://${req.headers.host ?? "localhost:4010"}`;
}

export async function routeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://mocks");
  if (url.pathname === "/health") return void send({ res } as Ctx, 200, { ok: true });
  const [, prefix = "", ...rest] = url.pathname.split("/");
  const reg = services.get(prefix);
  if (!reg) return void send({ res } as Ctx, 404, { error: "not found", path: url.pathname });
  const ctx: Ctx = {
    req,
    res,
    method: (req.method ?? "GET").toUpperCase(),
    path: "/" + rest.join("/"),
    service: reg.service,
    prefix,
    url,
    query: url.searchParams,
    raw: await readRaw(req),
    origin: originOf(req),
  };
  try {
    if (prefix !== "control") {
      logRequest(ctx);
      const fault = findFault(ctx);
      if (fault) {
        const r = faultResponse(ctx, fault);
        return void send(ctx, r.status, r.body, r.headers);
      }
    }
    if (await reg.handler(ctx)) return;
    send(ctx, 404, notFoundBody(ctx));
  } catch (error) {
    if (error instanceof HttpError) return void send(ctx, error.status, error.body, error.headers);
    throw error;
  }
}

function notFoundBody(ctx: Ctx) {
  return { error: "not found", service: ctx.service, method: ctx.method, path: ctx.path };
}
