import type { Ctx } from "./http";
import type { Handler } from "./router";

export type RouteFn = (ctx: Ctx, match: RegExpMatchArray) => unknown;
export type RouteTable = Array<[method: string, pattern: RegExp, fn: RouteFn]>;

const registered = new Map<string, Set<string>>();
const hits = new Set<string>();

const label = (service: string, method: string, pattern: RegExp) => `${service} ${method} ${pattern.source}`;

/** Dispatches by method and path. Every route is remembered so a test can prove each one was called. */
export function defineRoutes(service: string, table: RouteTable): Handler {
  const set = registered.get(service) ?? new Set<string>();
  registered.set(service, set);
  for (const [method, pattern] of table) set.add(label(service, method, pattern));
  return async (ctx) => {
    for (const [method, pattern, fn] of table) {
      if (method !== ctx.method) continue;
      const match = ctx.path.match(pattern);
      if (!match) continue;
      hits.add(label(service, method, pattern));
      await fn(ctx, match);
      return true;
    }
    return false;
  };
}

export function coveredRoutes(): string[] {
  return [...hits];
}

export function uncoveredRoutes(services: string[]): string[] {
  return services.flatMap((s) => [...(registered.get(s) ?? [])].filter((l) => !hits.has(l)));
}
