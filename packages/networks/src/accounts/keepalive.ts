import { record } from "@studio/core/activity/record";
import { SecretDecryptError } from "@studio/core/crypto/secrets";
import {
  members,
  roles,
  socialAccountApps,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { notify } from "@studio/core/notifications/notify";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { NETWORK_NAMES } from "../media-limits";
import { nowOf, providerContext, provider } from "./context";
import { openCredentials, sealCredentials } from "./crypto";
import { ACCOUNT_MESSAGES } from "./messages";
import { redactSecrets } from "./redact";
import { NetworkCallError, type AccountDeps, type Credentials } from "./types";

type Row = typeof socialAccounts.$inferSelect;

/** Why an account cannot be used right now. Groups that publish catch this and pause instead of failing. */
export class AccountAccessError extends Error {
  constructor(
    readonly code: "reconnect_needed" | "disconnected" | "not_found" | "unreadable",
    message: string,
  ) {
    super(message);
    this.name = "AccountAccessError";
  }
}

async function loadRow(deps: AccountDeps, id: string): Promise<Row | null> {
  const [row] = await deps.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
  return row ?? null;
}

function open(deps: AccountDeps, row: Row): Credentials {
  if (!row.credentialsEnc) throw new AccountAccessError("reconnect_needed", ACCOUNT_MESSAGES.reconnectNeeded);
  try {
    return openCredentials(deps.box, row.credentialsEnc);
  } catch (error) {
    if (error instanceof SecretDecryptError)
      throw new AccountAccessError(
        "unreadable",
        "The stored access for this account cannot be read with the current encryption key. Reconnect the account.",
      );
    throw error;
  }
}

const expiresSoon = (row: Row, now: Date, windowSeconds: number) =>
  !!row.tokenExpiresAt && row.tokenExpiresAt.getTime() - now.getTime() <= windowSeconds * 1000;

/**
 * The one way adapters, the composer and the publishing worker get an account's tokens.
 * Returns decrypted credentials, refreshing first when they are close to expiring.
 * Throws AccountAccessError when the account needs reconnecting; tokens never go to the browser from here.
 */
export async function getAccountCredentials(
  deps: AccountDeps,
  accountId: string,
): Promise<{ account: Omit<Row, "credentialsEnc">; credentials: Credentials }> {
  let row = await loadRow(deps, accountId);
  if (!row) throw new AccountAccessError("not_found", ACCOUNT_MESSAGES.notFound);
  if (row.status === "disconnected")
    throw new AccountAccessError("disconnected", "This account was disconnected.");
  if (row.status === "reconnect_needed")
    throw new AccountAccessError("reconnect_needed", ACCOUNT_MESSAGES.reconnectNeeded);
  const now = nowOf(deps);
  const p = provider(row.network);
  if (p.refresh && expiresSoon(row, now, p.refreshWindowSeconds)) {
    const result = await refreshAccount(deps, accountId);
    if (result === "reconnect_needed")
      throw new AccountAccessError("reconnect_needed", ACCOUNT_MESSAGES.reconnectNeeded);
    row = (await loadRow(deps, accountId)) ?? row;
  } else if (!p.refresh && row.tokenExpiresAt && row.tokenExpiresAt.getTime() <= now.getTime()) {
    await markReconnectNeeded(
      deps,
      accountId,
      "The access expired and this network gives no way to renew it.",
    );
    throw new AccountAccessError("reconnect_needed", ACCOUNT_MESSAGES.reconnectNeeded);
  }
  const credentials = open(deps, row);
  const { credentialsEnc: _sealed, ...account } = row;
  void _sealed;
  return { account, credentials };
}

export type RefreshResult = "refreshed" | "not_needed" | "reconnect_needed" | "retry_later";

/**
 * Refreshes one account's token. A grant the network says is gone, or a token that has already expired and
 * cannot be renewed, marks the account "Reconnect needed". A temporary failure (network down, rate limit) is
 * reported as retry_later and tried again by the next run.
 */
export async function refreshAccount(
  deps: AccountDeps,
  accountId: string,
  options: { force?: boolean } = {},
): Promise<RefreshResult> {
  const result = await deps.db.transaction(async (tx) => {
    // One refresher at a time per account: refresh tokens may rotate, so a second caller would hold a dead one.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${accountId}))`);
    const [row] = await tx.select().from(socialAccounts).where(eq(socialAccounts.id, accountId));
    if (!row || row.status !== "connected" || !row.credentialsEnc) return "not_needed" as const;
    const p = provider(row.network);
    const now = nowOf(deps);
    if (!options.force && !expiresSoon(row, now, p.refreshWindowSeconds)) return "not_needed" as const;
    const expired = !!row.tokenExpiresAt && row.tokenExpiresAt.getTime() <= now.getTime();
    if (!p.refresh) return expired ? ("reconnect_needed" as const) : ("not_needed" as const);
    // The owner removed this network's developer app values: there is nothing to refresh with.
    if (row.network !== "bluesky" && deps.settings[row.network].missing.length > 0)
      return "reconnect_needed" as const;
    let credentials: Credentials;
    try {
      credentials = openCredentials(deps.box, row.credentialsEnc);
    } catch {
      return "reconnect_needed" as const;
    }
    try {
      const next = await p.refresh(providerContext(deps, row.network), credentials);
      const merged: Credentials = { ...credentials, ...next };
      await tx
        .update(socialAccounts)
        .set({
          credentialsEnc: sealCredentials(deps.box, merged),
          tokenExpiresAt: merged.expiresAt ? new Date(merged.expiresAt) : null,
          updatedAt: now,
        })
        .where(eq(socialAccounts.id, accountId));
      return "refreshed" as const;
    } catch (error) {
      if (error instanceof NetworkCallError) {
        // A refusal of the refresh itself (400 to 499, other than "slow down" or timeout) means the grant is gone.
        const refused =
          error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
        if (error.revoked || refused || (expired && !options.force)) return "reconnect_needed" as const;
        return "retry_later" as const;
      }
      throw error;
    }
  });
  if (result === "reconnect_needed")
    await markReconnectNeeded(deps, accountId, "The network no longer accepts the saved access.");
  return result;
}

/** Active members who may connect accounts and can see this account. */
async function managersOf(deps: AccountDeps, accountId: string) {
  const links = (
    await deps.db.select().from(socialAccountApps).where(eq(socialAccountApps.accountId, accountId))
  ).map((l) => l.appSlug);
  const rows = await deps.db
    .select({ id: members.id, email: members.email, scope: members.appScope, permissions: roles.permissions })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.status, "active"));
  return rows.filter(
    (r) =>
      r.permissions.includes("social.accounts") &&
      (r.scope === null || r.scope.some((slug) => links.includes(slug))),
  );
}

/** Pauses an account's queued deliveries (with the note a member reads on the post). Returns how many were paused. */
export async function pauseAccountQueue(
  deps: AccountDeps,
  accountId: string,
  note: string = ACCOUNT_MESSAGES.pausedPost,
): Promise<number> {
  const queued = deps.db
    .select({ id: socialPosts.id })
    .from(socialPosts)
    .where(eq(socialPosts.status, "queued"));
  const paused = await deps.db
    .update(socialDeliveries)
    .set({ status: "paused", lastError: note, updatedAt: nowOf(deps) })
    .where(
      and(
        eq(socialDeliveries.accountId, accountId),
        eq(socialDeliveries.status, "pending"),
        inArray(socialDeliveries.socialPostId, queued),
      ),
    )
    .returning({ id: socialDeliveries.id });
  return paused.length;
}

/**
 * The network rejected the token as revoked or it cannot be renewed. Shows "Reconnect needed", pauses the account's
 * queued posts, drops the dead tokens and tells the members who can fix it by email and in the Studio.
 * Adapters call this when a publish is refused with an authorization error. Safe to call twice.
 */
export async function markReconnectNeeded(
  deps: AccountDeps,
  accountId: string,
  reason: string,
): Promise<boolean> {
  const [changed] = await deps.db
    .update(socialAccounts)
    .set({ status: "reconnect_needed", queuePaused: true, credentialsEnc: null, updatedAt: nowOf(deps) })
    .where(and(eq(socialAccounts.id, accountId), eq(socialAccounts.status, "connected")))
    .returning();
  if (!changed) return false;
  const paused = await pauseAccountQueue(deps, accountId);
  const network = NETWORK_NAMES[changed.network];
  await record(deps.db, {
    action: "account.reconnect_needed",
    targetType: "social_account",
    targetId: accountId,
    targetLabel: changed.name,
    details: { network: changed.network, reason: redactSecrets(reason).slice(0, 200), pausedPosts: paused },
  });
  const link = `${deps.appUrl.replace(/\/$/, "")}/accounts`;
  for (const member of await managersOf(deps, accountId)) {
    await notify(deps.db, {
      memberId: member.id,
      kind: "account.reconnect_needed",
      message: ACCOUNT_MESSAGES.reconnectNotice(changed.name, network),
      link: "/accounts",
    });
    try {
      await deps.mailer.send({
        to: member.email,
        subject: ACCOUNT_MESSAGES.reconnectMailSubject(changed.name, network),
        text: ACCOUNT_MESSAGES.reconnectMailBody(changed.name, network, link, paused),
      });
    } catch {
      // The notice in the Studio is the fallback when mail is down.
    }
  }
  return true;
}

/** Asks the network a cheap question with the saved token. A refusal marks the account; any other failure is ignored. */
export async function checkAccount(
  deps: AccountDeps,
  accountId: string,
): Promise<"ok" | "reconnect_needed" | "unknown"> {
  const row = await loadRow(deps, accountId);
  if (!row || row.status !== "connected" || !row.credentialsEnc) return "unknown";
  let credentials: Credentials;
  try {
    credentials = open(deps, row);
  } catch {
    return "unknown";
  }
  try {
    await provider(row.network).check(providerContext(deps, row.network), credentials);
    return "ok";
  } catch (error) {
    if (error instanceof NetworkCallError && error.revoked) {
      await markReconnectNeeded(deps, accountId, "The network rejected the saved access.");
      return "reconnect_needed";
    }
    return "unknown";
  }
}

async function connectedIds(deps: AccountDeps): Promise<{ id: string }[]> {
  return deps.db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.status, "connected"), isNotNull(socialAccounts.credentialsEnc)));
}

/** Job body: refreshes every account whose token is inside its network's refresh window. */
export async function refreshDueAccounts(deps: AccountDeps): Promise<Record<RefreshResult, number>> {
  const counts: Record<RefreshResult, number> = {
    refreshed: 0,
    not_needed: 0,
    reconnect_needed: 0,
    retry_later: 0,
  };
  for (const { id } of await connectedIds(deps)) {
    try {
      counts[await refreshAccount(deps, id)] += 1;
    } catch {
      counts.retry_later += 1;
    }
  }
  return counts;
}

/** Job body: finds revoked access on networks whose tokens do not expire (Facebook Pages, Instagram) and on all others once a day. */
export async function checkAllAccounts(deps: AccountDeps): Promise<{ ok: number; reconnectNeeded: number }> {
  let ok = 0;
  let reconnectNeeded = 0;
  for (const { id } of await connectedIds(deps)) {
    const state = await checkAccount(deps, id);
    if (state === "ok") ok += 1;
    if (state === "reconnect_needed") reconnectNeeded += 1;
  }
  return { ok, reconnectNeeded };
}
