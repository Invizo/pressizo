import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

/**
 * What acted for the member: a connected tool over MCP or the REST API, with the token's or app's name, or the
 * Studio's own assistant after the member said yes.
 */
export type Via = { kind: "mcp" | "api" | "assistant"; name: string };

/**
 * The request ID follows a piece of work from the web request into the database rows and the worker jobs it causes.
 * `via` names the connected tool behind it, so the activity log can.
 */
const storage = new AsyncLocalStorage<{ requestId: string; via?: Via }>();

const VALID = /^[A-Za-z0-9._-]{8,64}$/;

export function newRequestId(): string {
  return randomUUID();
}

/** An ID sent by our own proxy layer is kept; anything else is replaced, so a caller cannot forge log lines. */
export function acceptRequestId(candidate: string | null | undefined): string {
  return candidate && VALID.test(candidate) ? candidate : newRequestId();
}

export function currentRequestId(): string | null {
  return storage.getStore()?.requestId ?? null;
}

export function withRequestId<T>(requestId: string, fn: () => T): T {
  return storage.run({ requestId }, fn);
}

export function currentVia(): Via | null {
  return storage.getStore()?.via ?? null;
}

/** Names the tool for the rest of the request that `enterRequest` began. Without a request there is nothing to name. */
export function setVia(via: Via): void {
  const store = storage.getStore();
  if (store) store.via = via;
}

/** For a route handler: everything that runs after this in the same request carries the ID. */
export function enterRequest(requestId: string): void {
  storage.enterWith({ requestId });
}
