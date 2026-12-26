import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { accessTokens, oauthGrants, toolConnections } from "../db/schema";

/** Ends every token, connection and connected app of a member who is removed. The entry about the member says it all in the log. */
export async function endAllTools(db: Db, memberId: string, at: Date): Promise<void> {
  await db
    .update(accessTokens)
    .set({ revokedAt: at })
    .where(and(eq(accessTokens.memberId, memberId), isNull(accessTokens.revokedAt)));
  await db
    .update(toolConnections)
    .set({ endedAt: at })
    .where(and(eq(toolConnections.memberId, memberId), isNull(toolConnections.endedAt)));
  await db
    .update(oauthGrants)
    .set({ endedAt: at, endedReason: "owner" })
    .where(and(eq(oauthGrants.memberId, memberId), isNull(oauthGrants.endedAt)));
}
