import { record } from "@studio/core/activity/record";
import { settings, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import {
  dayIn,
  DEFAULT_SLOTS,
  firstFreeSlotOnDay,
  nextFreeSlot,
  normalizeSlots,
  slotsOnDay,
} from "@studio/core/schedule/slots";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { NetworkId } from "../media-limits";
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
  return (await heldBy(deps, accountIds, exceptPostId)).map((r) => r.at);
}

async function heldBy(
  deps: Pick<AccountDeps, "db">,
  accountIds: string[],
  exceptPostId?: string,
): Promise<{ at: Date; network: NetworkId }[]> {
  if (accountIds.length === 0) return [];
  const rows = await deps.db
    .select({ at: socialPosts.scheduledAt, id: socialPosts.id, network: socialAccounts.network })
    .from(socialDeliveries)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
    .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
    .where(
      and(
        inArray(socialDeliveries.accountId, accountIds),
        inArray(socialPosts.status, ["waiting_approval", "queued", "publishing"]),
        isNotNull(socialPosts.scheduledAt),
      ),
    );
  return rows.filter((r) => r.id !== exceptPostId).map((r) => ({ at: r.at!, network: r.network }));
}

export type WeekSlot = {
  at: string;
  state: "free" | "taken" | "past";
  /** The networks whose account has another post then. Which post it is stays unsaid: it may belong to other apps. */
  networks: NetworkId[];
};

/** The posting times of these accounts for a number of days, and the next free one, for the choice of a time in Compose. */
export async function postingTimes(
  deps: AccountDeps,
  accountIds: string[],
  zone: string,
  options: { from?: string; days?: number; exceptPostId?: string } = {},
): Promise<{ next: string | null; days: { day: string; slots: WeekSlot[] }[] }> {
  const now = nowOf(deps);
  const slots = [...new Set((await Promise.all(accountIds.map((id) => slotsForAccount(deps, id)))).flat())];
  const held = await heldBy(deps, accountIds, options.exceptPostId);
  const today = dayIn(now, zone);
  const from = options.from && options.from > today ? options.from : today;
  const days = Array.from({ length: options.days ?? 7 }, (_, i) => {
    const date = new Date(`${from}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + i);
    const day = date.toISOString().slice(0, 10);
    return {
      day,
      slots: slotsOnDay(day, slots, zone).map((at): WeekSlot => {
        const networks = [
          ...new Set(held.filter((h) => h.at.getTime() === at.getTime()).map((h) => h.network)),
        ];
        return {
          at: at.toISOString(),
          state: at <= now ? "past" : networks.length > 0 ? "taken" : "free",
          networks,
        };
      }),
    };
  });
  const next = slots.length === 0 ? null : nextFreeSlot({ now, slots, zone, taken: held.map((h) => h.at) });
  return { next: next?.toISOString() ?? null, days };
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
