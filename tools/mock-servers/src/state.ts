import { type Ctx, body, header, nextId } from "./http";

export interface LoggedRequest {
  n: number;
  at: string;
  service: string;
  prefix: string;
  method: string;
  path: string;
  query: Record<string, string>;
  /** Parsed JSON or form body; raw bytes are summarised as "<n bytes>". */
  body: unknown;
  /** Authorization is always replaced with its scheme and "[redacted]". */
  headers: Record<string, string>;
  /** Set when an injected failure answered instead of the mock. */
  faultId?: string;
}

export interface PostedItem {
  id: string;
  service: string;
  /** facebook and instagram share the meta service. */
  network: string;
  accountId: string;
  text: string;
  mediaIds: string[];
  url: string | null;
  createdAt: string;
  extra: Record<string, unknown>;
}

export interface Fault {
  id: string;
  service: string;
  status: number;
  /** How many requests it answers; null keeps failing until cleared. */
  times: number | null;
  method?: string;
  /** Only requests whose path contains this text. */
  pathIncludes?: string;
  retryAfterSeconds?: number;
  /** Answer with the network's "duplicate content" error shape. */
  duplicate?: boolean;
  body?: unknown;
  headers?: Record<string, string>;
  hits: number;
}

export type FaultInput = Omit<Fault, "id" | "hits" | "times"> & { times?: number | null };

let requests: LoggedRequest[] = [];
let posted: PostedItem[] = [];
let faults: Fault[] = [];
const resetHooks: Array<() => void> = [];
let counter = 0;

export function onReset(fn: () => void): void {
  resetHooks.push(fn);
}

export function resetAll(): void {
  requests = [];
  posted = [];
  faults = [];
  counter = 0;
  for (const fn of resetHooks) fn();
}

const KEPT_HEADERS = [
  "content-type",
  "idempotency-key",
  "linkedin-version",
  "x-restli-protocol-version",
  "x-github-api-version",
  "accept",
  "anthropic-version",
  "commandcode-session-id",
];

export function logRequest(ctx: Ctx): void {
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const v = header(ctx, name);
    if (v) headers[name] = v;
  }
  const auth = header(ctx, "authorization");
  if (auth) headers.authorization = `${auth.split(" ")[0]} [redacted]`;
  const type = header(ctx, "content-type") ?? "";
  let parsed: unknown = undefined;
  if (ctx.raw.length > 0) {
    const text = ctx.raw.toString("utf8");
    try {
      parsed = type.includes("form-urlencoded")
        ? Object.fromEntries(new URLSearchParams(text))
        : type.includes("json")
          ? JSON.parse(text)
          : type.includes("multipart/form-data")
            ? body(ctx)
            : `<${ctx.raw.length} bytes>`;
    } catch {
      parsed = `<${ctx.raw.length} bytes>`;
    }
  }
  counter += 1;
  requests.push({
    n: counter,
    at: new Date().toISOString(),
    service: ctx.service,
    prefix: ctx.prefix,
    method: ctx.method,
    path: ctx.path,
    query: Object.fromEntries(ctx.query),
    body: parsed,
    headers,
  });
  if (requests.length > 5000) requests.shift();
}

export function listRequests(filter: { service?: string; limit?: number } = {}): LoggedRequest[] {
  const all = filter.service ? requests.filter((r) => r.service === filter.service) : requests;
  return filter.limit ? all.slice(-filter.limit) : [...all];
}

export function recordPosted(
  item: Omit<PostedItem, "createdAt" | "extra"> & { extra?: Record<string, unknown> },
): PostedItem {
  const full: PostedItem = { createdAt: new Date().toISOString(), extra: {}, ...item };
  posted.push(full);
  return full;
}

export function listPosted(filter: { service?: string; network?: string } = {}): PostedItem[] {
  return posted.filter(
    (p) =>
      (!filter.service || p.service === filter.service) && (!filter.network || p.network === filter.network),
  );
}

export function addFault(input: FaultInput): Fault {
  const fault: Fault = {
    ...input,
    times: input.times === undefined ? 1 : input.times,
    id: nextId("fault_"),
    hits: 0,
  };
  faults.push(fault);
  return fault;
}

export function listFaults(): Fault[] {
  return [...faults];
}

export function clearFaults(filter: { id?: string; service?: string } = {}): number {
  const before = faults.length;
  faults = faults.filter((f) =>
    filter.id ? f.id !== filter.id : filter.service ? f.service !== filter.service : false,
  );
  return before - faults.length;
}

/** The first matching fault, counted as a hit; spent faults are removed. */
export function findFault(ctx: Ctx): Fault | undefined {
  const fault = faults.find(
    (f) =>
      f.service === ctx.service &&
      (!f.method || f.method.toUpperCase() === ctx.method) &&
      (!f.pathIncludes || ctx.path.includes(f.pathIncludes)),
  );
  if (!fault) return undefined;
  fault.hits += 1;
  const last = requests[requests.length - 1];
  if (last) last.faultId = fault.id;
  if (fault.times !== null && fault.hits >= fault.times) faults = faults.filter((f) => f !== fault);
  return fault;
}
