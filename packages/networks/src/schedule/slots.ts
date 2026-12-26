import { record } from "@studio/core/activity/record";
import { settings, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { DEFAULT_SLOTS, firstFreeSlotOnDay, nextFreeSlot, normalizeSlots } from "@studio/core/schedule/slots";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getAccountView, fail, type Failure } from "../accounts/accounts";
import { nowOf, type Scope } from "../accounts/context";
import { ACCOUNT_MESSAGES } from "../accounts/messages";
import type { AccountActor, AccountDeps } from "../accounts/types";

export const DEFAULT_SLOTS_KEY = "schedule.default_slots";

/** The times used by accounts that have none of their own: the workspace setting when saved, else 09:00, 12:30, 17:00. */
export async function workspaceSlots(deps: Pick<AccountDeps, "db">): Promise<string[]> {
  const [row] = await deps.db.select().from(settings).where(eq(settings.key, DEFAULT_SLOTS_KEY));
  if (Array.isArray(row?.value)) {
    const clean = normalizeSlots(row.value as string[]);
    if (clean.ok) return clean.slots;
  }
  return [...DEFAULT_SLOTS];
}

/** One account's posting times: its own list, or the workspace's. */
export async function slotsForAccount(deps: Pick<AccountDeps, "db">, accountId: string): Promise<string[]> {
  const [row] = await deps.db
    .select({ slots: socialAccounts.slots })
    .from(socialAccounts)
    .where(eq(socialAccounts.id, accountId));
  return row?.slots && row.slots.length > 0 ? row.slots : workspaceSlots(deps);
}

/**
 * Saves an account's posting times (null goes back to the workspace default). Needs "social.accounts", checked
 * by the caller; the account must be one the member can see.
 */
export async function setAccountSlots(
  deps: AccountDeps,
  actor: AccountActor,
  scope: Scope,
  accountId: string,
  input: string[] | null,
): Promise<{ ok: true; slots: string[] | null } | Failure> {
  const account = await getAccountView(deps, scope, accountId);
  if (!account) return fail(404, "not_found", ACCOUNT_MESSAGES.notFound);
  let slots: string[] | null = null;
  if (input !== null) {
    const clean = normalizeSlots(input);
    if (!clean.ok) return fail(400, "bad_slots", clean.message);
    slots = clean.slots;
  }
  await deps.db
    .update(socialAccounts)
    .set({ slots, updatedAt: nowOf(deps) })
    .where(eq(socialAccounts.id, accountId));
  await record(deps.db, {
    action: "account.slots_changed",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "social_account",
    targetId: accountId,
    targetLabel: account.name,
    ip: actor.ip ?? null,
    details: { network: account.network, slots: slots ?? "workspace default" },
  });
  return { ok: true, slots };
}

/** Moments already held on these accounts by posts that are waiting or queued (not the post being moved, `exceptPostId`). */
export async function takenMoments(
  deps: Pick<AccountDeps, "db">,
  accountIds: string[],
  exceptPostId?: string,
): Promise<Date[]> {
  if (accountIds.length === 0) return [];
  const rows = await deps.db
    .select({ at: socialPosts.scheduledAt, id: socialPosts.id })
    .from(socialDeliveries)
    .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
    .where(
      and(
        inArray(socialDeliveries.accountId, accountIds),
        inArray(socialPosts.status, ["waiting_approval", "queued", "publishing"]),
        isNotNull(socialPosts.scheduledAt),
      ),
    );
  return rows.filter((r) => r.id !== exceptPostId).map((r) => r.at!);
}

/**
 * The first posting time after now that is free on every chosen account. A post has one time, so the candidates
 * are the chosen accounts' slots together and "free" means none of those accounts has another post then.
 */
export async function nextFreeSlotFor(
  deps: AccountDeps,
  accountIds: string[],
  zone: string,
  options: { from?: Date; exceptPostId?: string } = {},
): Promise<Date | null> {
  const lists = await Promise.all(accountIds.map((id) => slotsForAccount(deps, id)));
  const slots = [...new Set(lists.flat())];
  if (slots.length === 0) return null;
  return nextFreeSlot({
    now: nowOf(deps),
    from: options.from,
    slots,
    zone,
    taken: await takenMoments(deps, accountIds, options.exceptPostId),
  });
}

/** The first free posting time on one calendar day (YYYY-MM-DD in the zone) for these accounts, or null. */
export async function firstFreeSlotOnDayFor(
  deps: AccountDeps,
  accountIds: string[],
  day: string,
  zone: string,
): Promise<Date | null> {
  const lists = await Promise.all(accountIds.map((id) => slotsForAccount(deps, id)));
  const slots = [...new Set(lists.flat())];
  if (slots.length === 0) return null;
  return firstFreeSlotOnDay({
    now: nowOf(deps),
    day,
    slots,
    zone,
    taken: await takenMoments(deps, accountIds),
  });
}
