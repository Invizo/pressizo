import { record } from "@studio/core/activity/record";
import { socialAccountApps, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { NETWORK_NAMES } from "../media-limits";
import { fail, getAccountView, type Failure } from "./accounts";
import { nowOf, providerContext, provider, type Scope } from "./context";
import { openCredentials } from "./crypto";
import { ACCOUNT_MESSAGES } from "./messages";
import type { AccountActor, AccountDeps } from "./types";

export type DisconnectResult = {
  ok: true;
  /** "revoked": the network ended the access. "unsupported" or "failed": the member has to finish in the network's settings. */
  revoke: "revoked" | "unsupported" | "failed";
  draftedPosts: number;
  message: string;
};

/**
 * Ends the connection: revokes the token at the network where it can, deletes the stored tokens, and turns every
 * queued post for this account back into a draft with a note. Posts that already went out stay as they are.
 */
export async function disconnectAccount(
  deps: AccountDeps,
  actor: AccountActor,
  scope: Scope,
  accountId: string,
): Promise<DisconnectResult | Failure> {
  const view = await getAccountView(deps, scope, accountId);
  if (!view) return fail(404, "not_found", ACCOUNT_MESSAGES.notFound);
  const [row] = await deps.db.select().from(socialAccounts).where(eq(socialAccounts.id, accountId));
  if (!row) return fail(404, "not_found", ACCOUNT_MESSAGES.notFound);
  if (scope !== null) {
    const links = await deps.db
      .select()
      .from(socialAccountApps)
      .where(eq(socialAccountApps.accountId, accountId));
    if (links.some((l) => !scope.includes(l.appSlug)) || row.company)
      return fail(
        403,
        "shared_account",
        "This account is also used by apps you do not work on. Ask someone who works on every app to disconnect it.",
      );
  }
  const network = NETWORK_NAMES[row.network];

  let revoke: DisconnectResult["revoke"] = "unsupported";
  if (row.credentialsEnc) {
    try {
      const credentials = openCredentials(deps.box, row.credentialsEnc);
      revoke = await provider(row.network).revoke(providerContext(deps, row.network), credentials);
    } catch {
      // An unreachable or already-dead token must not keep the member from disconnecting.
      revoke = "failed";
    }
  }

  const note = ACCOUNT_MESSAGES.disconnectedNote(row.name);
  const now = nowOf(deps);
  const drafted = await deps.db.transaction(async (tx) => {
    const forAccount = await tx
      .select({ postId: socialDeliveries.socialPostId })
      .from(socialDeliveries)
      .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
      .where(
        and(
          eq(socialDeliveries.accountId, accountId),
          inArray(socialDeliveries.status, ["pending", "paused"]),
          eq(socialPosts.status, "queued"),
        ),
      );
    const postIds = [...new Set(forAccount.map((d) => d.postId))];
    if (postIds.length > 0) {
      await tx
        .update(socialPosts)
        .set({ status: "draft", note, updatedAt: now })
        .where(inArray(socialPosts.id, postIds));
      await tx
        .delete(socialDeliveries)
        .where(
          and(
            inArray(socialDeliveries.socialPostId, postIds),
            inArray(socialDeliveries.status, ["pending", "paused"]),
          ),
        );
    }
    await tx
      .update(socialAccounts)
      .set({
        status: "disconnected",
        credentialsEnc: null,
        tokenExpiresAt: null,
        queuePaused: false,
        updatedAt: now,
      })
      .where(eq(socialAccounts.id, accountId));
    await tx.delete(socialAccountApps).where(eq(socialAccountApps.accountId, accountId));
    await tx.update(socialAccounts).set({ company: false }).where(eq(socialAccounts.id, accountId));
    return postIds.length;
  });

  await record(deps.db, {
    action: "account.disconnected",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "social_account",
    targetId: accountId,
    targetLabel: row.name,
    ip: actor.ip ?? null,
    details: { network: row.network, revoke, draftedPosts: drafted },
  });
  const message =
    revoke === "revoked"
      ? `${row.name} is disconnected and its access was ended at ${network}.`
      : `${row.name} is disconnected here. ${ACCOUNT_MESSAGES.disconnectedNoRevoke(network)}`;
  return { ok: true, revoke, draftedPosts: drafted, message };
}
