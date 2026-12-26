import { and, eq, isNull, lt, notExists, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { oauthClients, oauthCodes, oauthGrants, oauthTokens, toolCalls } from "../db/schema";
import { unusedSince } from "./grants";
import { REPEAT_HOURS } from "./repeat";

const DAY_MS = 86_400_000;

export type CleanUpReport = { calls: number; grants: number; codes: number; tokens: number; clients: number };

/** Removes what connected tools no longer need. Runs every hour in the worker. */
export async function cleanUpTools(db: Db, now: Date): Promise<CleanUpReport> {
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const calls = await db
    .delete(toolCalls)
    .where(lt(toolCalls.createdAt, new Date(now.getTime() - REPEAT_HOURS * 3_600_000)))
    .returning({ key: toolCalls.key });
  const grants = await db
    .update(oauthGrants)
    .set({ endedAt: now, endedReason: "unused" })
    .where(
      and(
        isNull(oauthGrants.endedAt),
        or(
          lt(oauthGrants.lastUsedAt, unusedSince(now)),
          and(isNull(oauthGrants.lastUsedAt), lt(oauthGrants.createdAt, unusedSince(now))),
        ),
      ),
    )
    .returning({ id: oauthGrants.id });
  // A used code stays for a day, so presenting it again still ends the access it gave.
  const codes = await db
    .delete(oauthCodes)
    .where(lt(oauthCodes.expiresAt, dayAgo))
    .returning({ hash: oauthCodes.codeHash });
  const tokens = await db
    .delete(oauthTokens)
    .where(lt(oauthTokens.expiresAt, now))
    .returning({ hash: oauthTokens.tokenHash });
  const clients = await db
    .delete(oauthClients)
    .where(
      and(
        lt(oauthClients.createdAt, dayAgo),
        notExists(db.select().from(oauthGrants).where(eq(oauthGrants.clientId, oauthClients.clientId))),
        notExists(db.select().from(oauthCodes).where(eq(oauthCodes.clientId, oauthClients.clientId))),
      ),
    )
    .returning({ id: oauthClients.clientId });
  return {
    calls: calls.length,
    grants: grants.length,
    codes: codes.length,
    tokens: tokens.length,
    clients: clients.length,
  };
}
