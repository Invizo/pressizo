import type { IncomingMessage, ServerResponse } from "node:http";

/** What every mock handler receives: the request with its body already read. */
export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  /** Path below the service prefix, always starting with "/". */
  path: string;
  /** The service the prefix belongs to (github, x, linkedin, bluesky, meta, threads, youtube). */
  service: string;
  /** The prefix the request arrived on, for example "x-auth". */
  prefix: string;
  url: URL;
  query: URLSearchParams;
  raw: Buffer;
  /** Origin this server is reachable on for the caller, used for absolute URLs in responses. */
  origin: string;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    public headers: Record<string, string> = {},
  ) {
    super(`HTTP ${status}`);
  }
}

export function header(ctx: Ctx, name: string): string | undefined {
  const v = ctx.req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

export function bearer(ctx: Ctx): string | undefined {
  const value = header(ctx, "authorization");
  const m = value?.match(/^(?:Bearer|token|OAuth)\s+(.+)$/i);
  return m?.[1];
}

/** Parses a JSON body, or a form body when the content type says so. Empty body gives {}. */
/** multipart/form-data: text parts become strings, file parts become {filename, size, type}. */
function multipart(ctx: Ctx, type: string): Record<string, unknown> {
  const boundary = /boundary=("?)([^";]+)\1/.exec(type)?.[2];
  if (!boundary)
    throw new HttpError(400, { error: "invalid_multipart", message: "Missing multipart boundary" });
  const out: Record<string, unknown> = {};
  const delimiter = Buffer.from(`--${boundary}`);
  let at = ctx.raw.indexOf(delimiter);
  while (at !== -1) {
    const start = at + delimiter.length;
    const next = ctx.raw.indexOf(delimiter, start);
    if (next === -1) break;
    // Each part is "\r\n<headers>\r\n\r\n<content>\r\n".
    const part = ctx.raw.subarray(start + 2, next - 2);
    const split = part.indexOf("\r\n\r\n");
    if (split !== -1) {
      const head = part.subarray(0, split).toString("utf8");
      const content = part.subarray(split + 4);
      const name = /name="([^"]*)"/.exec(head)?.[1];
      const filename = /filename="([^"]*)"/.exec(head)?.[1];
      const ctype = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1];
      if (name)
        out[name] =
          filename !== undefined ? { filename, size: content.length, type: ctype } : content.toString("utf8");
    }
    at = next;
  }
  return out;
}

export function body<T = Record<string, any>>(ctx: Ctx): T {
  const type = header(ctx, "content-type") ?? "";
  if (type.includes("multipart/form-data")) return multipart(ctx, type) as T;
  const text = ctx.raw.toString("utf8");
  if (!text.trim()) return {} as T;
  if (type.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(text)) as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, { error: "invalid_json", message: "Request body is not valid JSON" });
  }
}

/** Query string and body merged, for APIs (Graph) that accept parameters in either place. */
export function params(ctx: Ctx): Record<string, any> {
  const fromBody =
    ctx.raw.length > 0 && !(header(ctx, "content-type") ?? "").includes("octet") ? body(ctx) : {};
  return { ...Object.fromEntries(ctx.query), ...fromBody };
}

export function send(
  ctx: Ctx,
  status: number,
  payload?: unknown,
  headers: Record<string, string> = {},
): true {
  if (payload === undefined || status === 204) {
    ctx.res.writeHead(status, headers);
    ctx.res.end();
  } else {
    ctx.res.writeHead(status, { "content-type": "application/json", ...headers });
    ctx.res.end(JSON.stringify(payload));
  }
  return true;
}

const PIECE_MS = 15;

/**
 * Sends server-sent events one after another, as a model that is writing. `events` may wait between two of them.
 * Stops when the caller hangs up.
 */
export async function sendEvents(
  ctx: Ctx,
  events: Iterable<unknown> | AsyncIterable<unknown>,
  options: { named?: boolean; end?: string } = {},
): Promise<void> {
  ctx.res.writeHead(200, { "content-type": "text/event-stream" });
  ctx.res.write(": keep-alive\n\n");
  for await (const event of events) {
    if (ctx.res.destroyed) return;
    const name = options.named ? `event: ${(event as { type: string }).type}\n` : "";
    ctx.res.write(`${name}data: ${JSON.stringify(event)}\n\n`);
    await new Promise((r) => setTimeout(r, PIECE_MS));
  }
  ctx.res.end(options.end);
}

export function redirect(ctx: Ctx, location: string): true {
  ctx.res.writeHead(302, { location });
  ctx.res.end();
  return true;
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

export async function readRaw(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

let counter = 0;
export function nextId(prefix = ""): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}`;
}
