import { clientIp, type ProxyTrust } from "../auth/http";
import type { Db } from "../db/client";
import { logger } from "../logging/logger";
import type { ObjectStore } from "../media/storage";
import { consume, LIMITS } from "../rate-limit/limiter";
import { bearerToken } from "../tools/bearer";
import { findWebsiteKey, hashWebsiteKey, isOwnKey, MOST_A_MINUTE, websiteAccessPaused } from "./keys";
import { Budget, networkOf, WindowCounter } from "./limits";
import { UsageMeter } from "./usage";

/**
 * Who may read, in the order of what a check costs. Refusing from memory comes first, so a flood is turned away before
 * it reaches the database. The Studio's sign-in cookie is never looked at, and no address is asked for a key.
 */

const MINUTE = 60_000;
export const WRONG_KEYS = { limit: 30, windowMs: 15 * MINUTE };
export const PICTURES_A_MINUTE = 300;
export const PLACES = 20;
export const REQUEST_MS = 5_000;
/** Addresses in memory. About a megabyte for each of the two counts. */
const MOST_ADDRESSES = 10_000;
const MB = 1024 * 1024;

export type WebsiteState = {
  keys: WindowCounter;
  wrong: WindowCounter;
  pictures: WindowCounter;
  postPlaces: Budget;
  picturePlaces: Budget;
  /** Bytes of pictures on their way to browsers: a slow reader holds its picture in memory until the end. */
  sending: Budget;
  /** Keys that have worked here before, so a request that memory refuses can still be counted for its key. */
  known: Map<string, { id: string; perMinute: number }>;
  usage: UsageMeter;
};

export const newWebsiteState = (usage = new UsageMeter()): WebsiteState => ({
  keys: new WindowCounter(MINUTE, MOST_ADDRESSES, true),
  wrong: new WindowCounter(WRONG_KEYS.windowMs, MOST_ADDRESSES),
  pictures: new WindowCounter(MINUTE, MOST_ADDRESSES),
  postPlaces: new Budget(PLACES),
  picturePlaces: new Budget(PLACES),
  sending: new Budget(64 * MB, 26 * MB),
  known: new Map(),
  usage,
});

export type WebsiteDeps = {
  /** Connections of its own, so websites cannot use up the Studio's. */
  db: Db;
  store: Pick<ObjectStore, "get">;
  secret: string;
  appUrl: string;
  trustProxy: ProxyTrust;
  /** The time zone the server starts with, for while nobody has chosen one in Settings. */
  startZone?: string;
  state: WebsiteState;
  now?: () => Date;
  /** Only tests change it. */
  requestMs?: number;
};

export const WEBSITE_MESSAGES = {
  method: "This address can only be read. It takes GET and HEAD.",
  key: "This needs a website key of this Studio in the Authorization header. The key is missing, has ended or never existed.",
  wrongKeys: "Too many keys that do not work came from this network address. Wait before the next request.",
  keyLimit: "This key is over its limit of requests a minute. Keep each answer for a minute or longer.",
  pictureLimit: "Too many pictures were asked for from this network address. Wait a moment.",
  busy: "Too many requests are being answered right now. Try again in a moment.",
  slow: "The answer took too long. Try again in a moment.",
  paused: "Website access is paused in this Studio.",
  unavailable: "The Studio cannot answer right now. Try again in a moment.",
  notFound: "There is nothing at this address.",
} as const;

export function refusal(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "cache-control": "no-store", ...headers } },
  );
}
const later = (seconds: number) => ({ "retry-after": String(seconds) });
const tooMany = (message: string, seconds: number) => refusal(429, "rate_limited", message, later(seconds));
const unavailable = (code: string, message: string, seconds: number) =>
  refusal(503, code, message, later(seconds));

/** The same answer for whatever cannot be read, so it does not tell a hidden post from one that never was. */
export const notFound = () => refusal(404, "not_found", WEBSITE_MESSAGES.notFound);

const wrongMethod = (request: Request): Response | null =>
  request.method === "GET" || request.method === "HEAD"
    ? null
    : refusal(405, "method_not_allowed", WEBSITE_MESSAGES.method, { allow: "GET, HEAD" });

/** For addresses under the API that lead nowhere. */
export const nothingHere = (request: Request): Response => wrongMethod(request) ?? notFound();

const networkFrom = (deps: WebsiteDeps, request: Request): string | null => {
  const address = clientIp(request.headers, deps.trustProxy);
  return address && networkOf(address);
};

/**
 * Does the work on a place, for five seconds at most. The place stays taken until the work has really ended, also when
 * nobody waits for it any more: otherwise slow work would pile up behind quick refusals.
 */
async function onPlace(
  deps: WebsiteDeps,
  request: Request,
  places: Budget,
  work: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
  const free = places.take();
  if (!free) return unavailable("busy", WEBSITE_MESSAGES.busy, 2);
  const late = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<Response>((resolve) => {
    timer = setTimeout(() => {
      late.abort();
      resolve(unavailable("slow", WEBSITE_MESSAGES.slow, 5));
    }, deps.requestMs ?? REQUEST_MS);
  });
  const working = Promise.resolve()
    .then(() => work(AbortSignal.any([late.signal, request.signal])))
    .catch((error: unknown) => {
      if (!late.signal.aborted && !request.signal.aborted)
        logger().error({ event: "website.failed", err: error }, "a website request failed");
      return unavailable("unavailable", WEBSITE_MESSAGES.unavailable, 5);
    })
    .finally(free);
  try {
    return await Promise.race([working, tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

/** Answers with `work` when the request has a key of `app` that may be used now. */
export async function withKey(
  deps: WebsiteDeps,
  request: Request,
  app: string,
  work: () => Promise<Response>,
): Promise<Response> {
  const method = wrongMethod(request);
  if (method) return method;
  const { state } = deps;
  const at = deps.now?.() ?? new Date();
  const now = at.getTime();
  const network = networkFrom(deps, request);
  if (network && state.wrong.hits(network, now) >= WRONG_KEYS.limit)
    return tooMany(WEBSITE_MESSAGES.wrongKeys, state.wrong.secondsLeft(network, now));

  const wrongKey = (sent: boolean) => {
    if (sent && network) state.wrong.add(network, now);
    return refusal(401, "wrong_key", WEBSITE_MESSAGES.key, { "www-authenticate": "Bearer" });
  };
  const key = bearerToken(request);
  if (!key) return wrongKey(request.headers.has("authorization"));
  if (!isOwnKey(deps.secret, key)) return wrongKey(true);

  const hash = hashWebsiteKey(deps.secret, key);
  const known = state.known.get(hash);
  const count = (kind: "answered" | "refused", id = known?.id) => id && state.usage.add(id, kind, now);
  if (state.keys.add(hash, now) > (known?.perMinute ?? MOST_A_MINUTE)) {
    count("refused");
    return tooMany(WEBSITE_MESSAGES.keyLimit, state.keys.secondsLeft(hash, now));
  }

  let id = known?.id;
  const answer = await onPlace(deps, request, state.postPlaces, async () => {
    const found = await findWebsiteKey(deps.db, hash, at);
    if (!found) {
      id = undefined;
      return wrongKey(true);
    }
    id = found.id;
    state.known.set(hash, { id: found.id, perMinute: found.perMinute });
    if (found.paused) return unavailable("paused", WEBSITE_MESSAGES.paused, 60);
    const shared = await consume(deps.db, { ...LIMITS.websiteKey, limit: found.perMinute }, found.id, at);
    if (!shared.allowed) return tooMany(WEBSITE_MESSAGES.keyLimit, shared.retryAfterSeconds);
    return found.app === app ? work() : notFound();
  });
  count(answer.status === 429 || answer.status === 503 ? "refused" : "answered", id);
  return answer;
}

/** Pictures need no key: visitors' browsers load them. `network` is null when the visitor's address is not known. */
export async function withoutKey(
  deps: WebsiteDeps,
  request: Request,
  work: (signal: AbortSignal, network: string | null) => Promise<Response>,
): Promise<Response> {
  const method = wrongMethod(request);
  if (method) return method;
  const { state } = deps;
  const now = (deps.now?.() ?? new Date()).getTime();
  const network = networkFrom(deps, request);
  if (network && state.pictures.add(network, now) > PICTURES_A_MINUTE)
    return tooMany(WEBSITE_MESSAGES.pictureLimit, state.pictures.secondsLeft(network, now));
  return onPlace(deps, request, state.picturePlaces, async (signal) =>
    (await websiteAccessPaused(deps.db))
      ? unavailable("paused", WEBSITE_MESSAGES.paused, 60)
      : work(signal, network),
  );
}

export { tooMany, unavailable };
