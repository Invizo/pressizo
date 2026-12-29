import { clientIp, jsonResponse } from "@studio/core/auth/http";
import type { SaveOptions } from "@studio/core/docs/docs";
import { DOC_LIMITS } from "@studio/core/docs/schema";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "./auth";

export type DocContext = { params: Promise<{ id: string }> };

export const docOptions = (request: Request): SaveOptions => ({
  ip: clientIp(request.headers, authDeps().trustProxy),
});

type Refused = { ok: false; status: number; code: string; message: string };

/** The answer of a doc service as a response. A refusal keeps what comes with it, for example the missing steps. */
export function docAnswer<T extends { ok: true }>(result: T | Refused): Response {
  if (result.ok) return jsonResponse(200, result);
  const { status, code, ok: _, ...rest } = result;
  return jsonResponse(status, { error: code, ...rest });
}

/** A body that can hold a whole doc, with room for the signs around it. */
export const readDocBody = (request: Request) => readJsonBody(request, DOC_LIMITS.bytes + 100_000);

export const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
/** null and a string pass; anything else is as if it was not sent. */
export const textOrNull = (value: unknown): string | null | undefined =>
  value === null ? null : textOf(value);
export const wholeNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
