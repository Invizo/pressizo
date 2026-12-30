import { record } from "@studio/core/activity/record";
import { knownApps, lockApp } from "@studio/core/apps/lock";
import { members, socialAccountApps, socialAccounts, socialDeliveries } from "@studio/core/db/schema";
import { and, count, eq, inArray, ne } from "drizzle-orm";
import type { NetworkId } from "../media-limits";
import { nowOf, type Scope } from "./context";
import { ACCOUNT_MESSAGES } from "./messages";
import type { AccountActor, AccountDeps } from "./types";

/** What the browser may see of an account. There is deliberately no credentials field here. */
export type AccountView = {
  id: string;
  network: NetworkId;
  kind: string;
  name: string;
  handle: string | null;
  pictureUrl: string | null;
  status: "connected" | "reconnect_needed";
  /** It posts for the whole company, so every member can use it, whatever apps they work on. */
  company: boolean;
  /** The member may change it: one of their apps is linked to it, or they work on every app. */
  manageable: boolean;
  /** Every linked app slug. A scoped member only gets the slugs in their scope. */
  apps: string[];
  queuePaused: boolean;
  /** The account's own daily posting times (HH:MM); null means the workspace default. */
  slots: string[] | null;
  tokenExpiresAt: Date | null;
  connectedByName: string | null;
  connectedAt: Date;
};

export type Failure = { ok: false; status: number; code: string; message: string };
export const fail = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

type Row = typeof socialAccounts.$inferSelect;

function view(row: Row, links: string[], connectedByName: string | null, scope: Scope): AccountView {
  return {
    id: row.id,
    network: row.network,
    kind: row.targetKind,
    name: row.name,
    handle: row.handle,
    pictureUrl: row.pictureUrl,
    status: row.status === "reconnect_needed" ? "reconnect_needed" : "connected",
    company: row.company,
    manageable: linkedTo(scope, links),
    apps: scope === null ? links : links.filter((slug) => scope.includes(slug)),
    queuePaused: row.queuePaused,
    slots: row.slots,
    tokenExpiresAt: row.tokenExpiresAt,
    connectedByName,
    connectedAt: row.createdAt,
  };
}

/** Whether an account is linked to one of the member's apps. Only then may a scoped member change it. */
export const linkedTo = (scope: Scope, links: string[]): boolean =>
  scope === null || links.some((slug) => scope.includes(slug));

/** Whether a member can see an account and post with it: one of their apps, or one of the whole company. */
const usableFor = (scope: Scope, company: boolean, links: string[]): boolean =>
  company || linkedTo(scope, links);

async function linksByAccount(deps: AccountDeps): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (const link of await deps.db.select().from(socialAccountApps)) {
    map.set(link.accountId, [...(map.get(link.accountId) ?? []), link.appSlug]);
  }
  return map;
}

/** Connected and reconnect-needed accounts the member may see. Disconnected ones are not listed. */
export async function listAccounts(deps: AccountDeps, scope: Scope): Promise<AccountView[]> {
  const rows = await deps.db
    .select({ account: socialAccounts, by: members.name })
    .from(socialAccounts)
    .leftJoin(members, eq(members.id, socialAccounts.connectedBy))
    .where(ne(socialAccounts.status, "disconnected"));
  const links = await linksByAccount(deps);
  return rows
    .map((r) => ({ r, l: links.get(r.account.id) ?? [] }))
    .filter(({ r, l }) => usableFor(scope, r.account.company, l))
    .map(({ r, l }) => view(r.account, l, r.by, scope))
    .sort((a, b) => a.network.localeCompare(b.network) || a.name.localeCompare(b.name));
}

/** One account if it is visible to the scope, else null (a 404 for the caller: it must not reveal other apps' accounts). */
export async function getAccountView(
  deps: AccountDeps,
  scope: Scope,
  id: string,
): Promise<AccountView | null> {
  return (await listAccounts(deps, scope)).find((a) => a.id === id) ?? null;
}

/**
 * One account the member is about to change. What they cannot see does not exist for them. One of the whole company they
 * can use, but its times, its queue and its links concern apps they do not work on.
 */
export async function getManagedAccount(
  deps: AccountDeps,
  scope: Scope,
  id: string,
): Promise<{ ok: true; account: AccountView } | Failure> {
  const account = await getAccountView(deps, scope, id);
  if (!account) return fail(404, "not_found", ACCOUNT_MESSAGES.notFound);
  if (!account.manageable) return fail(403, "company_account", ACCOUNT_MESSAGES.companyAccount);
  return { ok: true, account };
}

/** Account ids a scoped member may use in the composer and queue. */
export async function visibleAccountIds(deps: AccountDeps, scope: Scope): Promise<string[]> {
  return (await listAccounts(deps, scope)).map((a) => a.id);
}

/** How many queued posts wait for each account to be reconnected. Accounts without any are left out. */
export async function pausedPostCounts(
  deps: AccountDeps,
  accountIds: string[],
): Promise<Map<string, number>> {
  if (accountIds.length === 0) return new Map();
  const rows = await deps.db
    .select({ id: socialDeliveries.accountId, posts: count() })
    .from(socialDeliveries)
    .where(and(inArray(socialDeliveries.accountId, accountIds), eq(socialDeliveries.status, "paused")))
    .groupBy(socialDeliveries.accountId);
  return new Map(rows.map((r) => [r.id, r.posts]));
}

export type LinkInput = { apps: string[]; company: boolean };

/** Links an account to apps, each held until the transaction ends. False when one of them was removed meanwhile. */
export async function linkApps(
  tx: Pick<AccountDeps["db"], "select" | "insert">,
  accountId: string,
  slugs: readonly string[],
): Promise<boolean> {
  for (const appSlug of slugs) {
    if (!(await lockApp(tx, appSlug))) return false;
    await tx.insert(socialAccountApps).values({ accountId, appSlug });
  }
  return true;
}

/** Undoes the transaction in which an app turned out to be gone. */
export class AppGone extends Error {}

/** Checks the chosen links against what the member may do. */
export async function validateLinks(
  deps: AccountDeps,
  scope: Scope,
  input: LinkInput,
): Promise<Failure | { ok: true; apps: string[] }> {
  const slugs = [...new Set(input.apps.map((s) => s.trim()).filter(Boolean))];
  if (input.company && scope !== null)
    return fail(403, "company_needs_all_apps", ACCOUNT_MESSAGES.companyNeedsAll);
  if (scope !== null && slugs.some((slug) => !scope.includes(slug)))
    return fail(403, "link_outside_scope", ACCOUNT_MESSAGES.linkOutsideScope);
  if (slugs.length > 0) {
    const found = await knownApps(deps.db, slugs);
    if (found.length !== slugs.length) return fail(422, "app_not_found", ACCOUNT_MESSAGES.appNotFound);
  }
  return { ok: true, apps: slugs };
}

/**
 * Replaces the links an actor may change. An unscoped member sets the whole list and the company flag;
 * a scoped member sets only the apps in their scope and what lies outside it stays as it was.
 * At least one link must remain.
 */
export async function setLinks(
  deps: AccountDeps,
  scope: Scope,
  accountId: string,
  input: LinkInput,
): Promise<Failure | { ok: true; apps: string[]; company: boolean }> {
  const checked = await validateLinks(deps, scope, input);
  if (!checked.ok) return checked;
  const [row] = await deps.db.select().from(socialAccounts).where(eq(socialAccounts.id, accountId));
  if (!row) return fail(404, "not_found", ACCOUNT_MESSAGES.notFound);
  const current = (
    await deps.db.select().from(socialAccountApps).where(eq(socialAccountApps.accountId, accountId))
  ).map((l) => l.appSlug);
  const kept = scope === null ? [] : current.filter((slug) => !scope.includes(slug));
  const nextApps = [...new Set([...kept, ...checked.apps])];
  const company = scope === null ? input.company : row.company;
  if (nextApps.length === 0 && !company) return fail(422, "link_one", ACCOUNT_MESSAGES.linkOne);
  try {
    await deps.db.transaction(async (tx) => {
      await tx.delete(socialAccountApps).where(eq(socialAccountApps.accountId, accountId));
      if (!(await linkApps(tx, accountId, nextApps))) throw new AppGone();
      await tx
        .update(socialAccounts)
        .set({ company, updatedAt: nowOf(deps) })
        .where(eq(socialAccounts.id, accountId));
    });
  } catch (error) {
    if (!(error instanceof AppGone)) throw error;
    return fail(422, "app_not_found", ACCOUNT_MESSAGES.appNotFound);
  }
  return { ok: true, apps: nextApps, company };
}

/** The links of an account in the member's scope, for the "link to" dialog. */
export async function changeLinks(
  deps: AccountDeps,
  actor: AccountActor,
  scope: Scope,
  accountId: string,
  input: LinkInput,
): Promise<Failure | { ok: true; account: AccountView }> {
  const found = await getManagedAccount(deps, scope, accountId);
  if (!found.ok) return found;
  const existing = found.account;
  const result = await setLinks(deps, scope, accountId, input);
  if (!result.ok) return result;
  await record(deps.db, {
    action: "account.links_changed",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "social_account",
    targetId: accountId,
    targetLabel: existing.name,
    ip: actor.ip ?? null,
    details: { network: existing.network, apps: result.apps, company: result.company },
  });
  return { ok: true, account: (await getAccountView(deps, scope, accountId))! };
}

export async function accountRow(deps: AccountDeps, id: string): Promise<Row | null> {
  const [row] = await deps.db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.id, id), ne(socialAccounts.status, "disconnected")));
  return row ?? null;
}
