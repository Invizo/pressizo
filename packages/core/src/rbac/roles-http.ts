import { jsonResponse } from "../auth/http";
import type { GuardSession } from "./authorize";
import type { RoleActor, RoleResult } from "./roles";
import { readText } from "../net/body";

/** Helpers shared by the role routes. The routes themselves call the guard (route-manifest.test.ts). */

/** The object in the body: an empty one when it is not JSON, and null when it is longer than `max` characters. */
export async function readJsonUpTo(request: Request, max: number): Promise<Record<string, unknown> | null> {
  try {
    const text = await readText(request, max);
    if (text === null) return null;
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** For forms, which never get that long: a body above `max` counts as empty. */
export const readJsonBody = async (request: Request, max = 10_000): Promise<Record<string, unknown>> =>
  (await readJsonUpTo(request, max)) ?? {};

/** The acting member. Always their own role, never a previewed one. */
export function actorFrom(session: GuardSession, ip: string | null): RoleActor {
  return {
    memberId: session.member.id,
    roleKey: session.role.key,
    permissions: session.role.permissions,
    roleId: session.role.id,
    email: session.member.email,
    name: session.member.name,
    ip,
  };
}

export function roleResponse(result: RoleResult, successStatus = 200): Response {
  if (result.ok) return jsonResponse(successStatus, { role: result.role });
  return jsonResponse(result.status, {
    error: result.code,
    message: result.message,
    ...(result.holders ? { holders: result.holders } : {}),
  });
}
