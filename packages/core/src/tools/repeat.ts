import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Db } from "../db/client";
import { toolCalls } from "../db/schema";

/**
 * Repeat keys. A tool that did not get an answer sends the same call with the same key again and gets the first
 * answer. The row is written before the operation runs, so two calls at the same moment cannot both act.
 */

export const REPEAT_KEY = /^[A-Za-z0-9._:-]{8,100}$/;
export const REPEAT_HOURS = 24;

export type RepeatStart =
  { state: "new" } | { state: "done"; answer: unknown } | { state: "running" } | { state: "other_input" };

type CallKey = { credentialId: string; key: string };

/** The same value written in any key order gives the same hash. */
export function inputHash(operation: string, input: unknown): string {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([, v]) => v !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, v]) => [k, sorted(v)]),
          )
        : value;
  return createHash("sha256")
    .update(`${operation}\0${JSON.stringify(sorted(input))}`)
    .digest("hex");
}

export async function startCall(
  db: Db,
  { credentialId, key }: CallKey,
  operation: string,
  input: unknown,
): Promise<RepeatStart> {
  const hash = inputHash(operation, input);
  const made = await db
    .insert(toolCalls)
    .values({ credentialId, key, operation, inputHash: hash })
    .onConflictDoNothing()
    .returning({ key: toolCalls.key });
  if (made.length > 0) return { state: "new" };
  const [row] = await db
    .select()
    .from(toolCalls)
    .where(and(eq(toolCalls.credentialId, credentialId), eq(toolCalls.key, key)));
  // Removed between the two statements: the first call failed, so this one may run.
  if (!row) return startCall(db, { credentialId, key }, operation, input);
  if (row.inputHash !== hash) return { state: "other_input" };
  return row.answer === null ? { state: "running" } : { state: "done", answer: row.answer };
}

export async function finishCall(db: Db, { credentialId, key }: CallKey, answer: unknown): Promise<void> {
  await db
    .update(toolCalls)
    .set({ answer })
    .where(and(eq(toolCalls.credentialId, credentialId), eq(toolCalls.key, key)));
}

/** A refused call changed nothing, so the same key may be used again once the reason is gone. */
export async function forgetCall(db: Db, { credentialId, key }: CallKey): Promise<void> {
  await db.delete(toolCalls).where(and(eq(toolCalls.credentialId, credentialId), eq(toolCalls.key, key)));
}
