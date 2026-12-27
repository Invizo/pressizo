import { randomBytes } from "node:crypto";
import { record } from "@studio/core/activity/record";
import {
  oauthStates,
  pendingConnections,
  socialAccountApps,
  socialAccounts,
  socialDeliveries,
} from "@studio/core/db/schema";
import { and, eq, lt } from "drizzle-orm";
import type { NetworkId } from "../media-limits";
import { NETWORK_NAMES } from "../media-limits";
import {
  AppGone,
  fail,
  getAccountView,
  linkApps,
  setLinks,
  validateLinks,
  visibleTo,
  type AccountView,
  type Failure,
  type LinkInput,
} from "./accounts";
import { nowOf, providerContext, provider, type Scope } from "./context";
import { sealCredentials } from "./crypto";
import { ACCOUNT_MESSAGES } from "./messages";
import { blueskySignIn, pkcePair } from "./providers";
import { NetworkCallError, type AccountActor, type AccountDeps, type Target } from "./types";

const STATE_MINUTES = 10;
const PENDING_MINUTES = 15;
const minutes = (date: Date, n: number) => new Date(date.getTime() + n * 60_000);

export type Session = { memberId: string; sessionId: string };

async function sweep(deps: AccountDeps, now: Date): Promise<void> {
  await deps.db.delete(oauthStates).where(lt(oauthStates.expiresAt, now));
  await deps.db.delete(pendingConnections).where(lt(pendingConnections.expiresAt, now));
}

/** Starts the network's own sign-in: stores a one-time state (and PKCE verifier) bound to this session and returns where to send the browser. */
export async function startConnect(
  deps: AccountDeps,
  network: NetworkId,
  who: Session,
): Promise<{ ok: true; url: string } | Failure> {
  const settings = deps.settings[network];
  if (settings.missing.length > 0)
    return fail(409, "not_configured", ACCOUNT_MESSAGES.notSetUpFor(NETWORK_NAMES[network]));
  if (network === "bluesky") return fail(400, "use_app_password", ACCOUNT_MESSAGES.blueskyFields);
  const now = nowOf(deps);
  await sweep(deps, now);
  const state = randomBytes(32).toString("base64url");
  const p = provider(network);
  const pkce = p.usesPkce ? pkcePair() : null;
  await deps.db.insert(oauthStates).values({
    state,
    network,
    memberId: who.memberId,
    sessionId: who.sessionId,
    codeVerifierEnc: pkce ? deps.box.encrypt(pkce.verifier) : null,
    expiresAt: minutes(now, STATE_MINUTES),
  });
  return {
    ok: true,
    url: p.authorizeUrl(providerContext(deps, network), { state, challenge: pkce?.challenge ?? null }),
  };
}

export type CallbackResult =
  | { kind: "cancelled" }
  | { kind: "pending"; id: string }
  | { kind: "invalid" }
  | { kind: "error"; message: string };

const DENIED = /denied|cancel/i;

/**
 * The network's redirect back. The state must exist, be unused and young, and belong to this very session and network;
 * it is consumed whatever the outcome so a replayed link does nothing.
 */
export async function handleCallback(
  deps: AccountDeps,
  network: NetworkId,
  params: URLSearchParams,
  who: Session & Partial<Omit<AccountActor, "memberId">>,
): Promise<CallbackResult> {
  const stateValue = params.get("state") ?? "";
  if (!stateValue) return { kind: "invalid" };
  const [row] = await deps.db.delete(oauthStates).where(eq(oauthStates.state, stateValue)).returning();
  const now = nowOf(deps);
  if (
    !row ||
    row.network !== network ||
    row.memberId !== who.memberId ||
    row.sessionId !== who.sessionId ||
    row.expiresAt.getTime() <= now.getTime()
  )
    return { kind: "invalid" };

  const name = NETWORK_NAMES[network];
  const error = params.get("error");
  if (error) {
    if (DENIED.test(error)) {
      await record(deps.db, {
        action: "account.connect_cancelled",
        memberId: who.memberId,
        actorEmail: who.email ?? null,
        actorName: who.name ?? null,
        ip: who.ip ?? null,
        targetType: "network",
        targetLabel: name,
        details: { network },
      });
      return { kind: "cancelled" };
    }
    // LinkedIn says unauthorized_scope_error; the OAuth standard name is invalid_scope.
    if (/scope/i.test(error)) return { kind: "error", message: ACCOUNT_MESSAGES.permissionsRefused(name) };
    return {
      kind: "error",
      message: ACCOUNT_MESSAGES.exchangeFailed(name, `error ${error.replace(/[^\w.-]/g, "").slice(0, 40)}`),
    };
  }
  const code = params.get("code");
  if (!code) return { kind: "invalid" };

  const p = provider(network);
  const ctx = providerContext(deps, network);
  try {
    const verifier = row.codeVerifierEnc ? deps.box.decrypt(row.codeVerifierEnc) : null;
    const grant = await p.exchange(ctx, { code, verifier });
    if (grant.grantedScopes) {
      const missing = p.requiredScopes(ctx.settings).filter((s) => !grant.grantedScopes!.includes(s));
      if (missing.length > 0)
        return { kind: "error", message: ACCOUNT_MESSAGES.missingPermissions(name, missing) };
    }
    const targets = await p.discover(ctx, grant);
    if (targets.length === 0) return { kind: "error", message: ACCOUNT_MESSAGES.nothingToConnect(name) };
    return { kind: "pending", id: await storePending(deps, network, who, targets) };
  } catch (e) {
    if (e instanceof NetworkCallError)
      return { kind: "error", message: ACCOUNT_MESSAGES.exchangeFailed(name, e.message) };
    throw e;
  }
}

async function storePending(
  deps: AccountDeps,
  network: NetworkId,
  who: Session,
  targets: Target[],
): Promise<string> {
  const [row] = await deps.db
    .insert(pendingConnections)
    .values({
      network,
      memberId: who.memberId,
      sessionId: who.sessionId,
      targetsEnc: deps.box.encryptJson(targets),
      expiresAt: minutes(nowOf(deps), PENDING_MINUTES),
    })
    .returning({ id: pendingConnections.id });
  return row!.id;
}

/** Bluesky: handle and app password, checked against the server, then the same "choose links" step. */
export async function connectBluesky(
  deps: AccountDeps,
  who: Session,
  input: { handle: string; appPassword: string },
): Promise<{ ok: true; id: string } | Failure> {
  const settings = deps.settings.bluesky;
  if (settings.missing.length > 0) return fail(409, "not_configured", ACCOUNT_MESSAGES.blueskyOff);
  const handle = input.handle.trim().replace(/^@/, "");
  if (!handle || !input.appPassword.trim())
    return fail(422, "missing_fields", ACCOUNT_MESSAGES.blueskyFields);
  await sweep(deps, nowOf(deps));
  try {
    const target = await blueskySignIn(providerContext(deps, "bluesky"), handle, input.appPassword.trim());
    return { ok: true, id: await storePending(deps, "bluesky", who, [target]) };
  } catch (e) {
    if (e instanceof NetworkCallError)
      return fail(
        e.status === 400 || e.status === 401 ? 422 : 502,
        "bluesky_refused",
        e.status === 0 ? e.message : ACCOUNT_MESSAGES.refusedBluesky,
      );
    throw e;
  }
}

export type PendingView = {
  id: string;
  network: NetworkId;
  targets: {
    externalId: string;
    kind: string;
    name: string;
    handle: string | null;
    pictureUrl: string | null;
    alreadyConnected: boolean;
    /** What an account that is already connected is linked to, so a reconnect keeps its choices. */
    links: { apps: string[]; company: boolean } | null;
  }[];
};

export async function loadPending(deps: AccountDeps, id: string, who: Session) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await deps.db.select().from(pendingConnections).where(eq(pendingConnections.id, id));
  if (!row || row.memberId !== who.memberId || row.sessionId !== who.sessionId) return null;
  if (row.expiresAt.getTime() <= nowOf(deps).getTime()) return null;
  return { row, targets: deps.box.decryptJson<Target[]>(row.targetsEnc) };
}

export async function getPending(
  deps: AccountDeps,
  id: string,
  who: Session,
  scope: Scope = null,
): Promise<PendingView | null> {
  const found = await loadPending(deps, id, who);
  if (!found) return null;
  const existing = await deps.db
    .select()
    .from(socialAccounts)
    .where(eq(socialAccounts.network, found.row.network));
  const links = await deps.db.select().from(socialAccountApps);
  const current = new Map(
    existing
      .filter((e) => e.status !== "disconnected")
      .map((e) => {
        const slugs = links.filter((l) => l.accountId === e.id).map((l) => l.appSlug);
        return [
          e.externalId,
          visibleTo(scope, slugs)
            ? {
                apps: scope === null ? slugs : slugs.filter((x) => scope.includes(x)),
                company: scope === null && e.company,
              }
            : null,
        ] as const;
      }),
  );
  return {
    id: found.row.id,
    network: found.row.network,
    targets: found.targets.map((t) => ({
      externalId: t.externalId,
      kind: t.kind,
      name: t.name,
      handle: t.handle,
      pictureUrl: t.pictureUrl,
      alreadyConnected: current.has(t.externalId),
      links: current.get(t.externalId) ?? null,
    })),
  };
}

export async function cancelPending(deps: AccountDeps, id: string, who: Session): Promise<void> {
  const found = await loadPending(deps, id, who);
  if (found) await deps.db.delete(pendingConnections).where(eq(pendingConnections.id, id));
}

/** Resumes what a lost connection paused. */
export async function resumeAccountQueue(deps: AccountDeps, accountId: string): Promise<number> {
  const resumed = await deps.db
    .update(socialDeliveries)
    .set({ status: "pending", lastError: null, updatedAt: nowOf(deps) })
    .where(and(eq(socialDeliveries.accountId, accountId), eq(socialDeliveries.status, "paused")))
    .returning({ id: socialDeliveries.id });
  await deps.db
    .update(socialAccounts)
    .set({ queuePaused: false, updatedAt: nowOf(deps) })
    .where(eq(socialAccounts.id, accountId));
  return resumed.length;
}

/** The accounts to save: each with its own links, or several that share the same ones. */
export type ConfirmInput = { id: string } & (
  { accounts: ({ externalId: string } & LinkInput)[] } | ({ externalIds: string[] } & LinkInput)
);

/** Saves the chosen targets as accounts (a connect or a reconnect), each linked to its apps or the company. */
export async function confirmPending(
  deps: AccountDeps,
  actor: AccountActor,
  scope: Scope,
  who: Session,
  input: ConfirmInput,
): Promise<{ ok: true; accounts: AccountView[] } | Failure> {
  const found = await loadPending(deps, input.id, who);
  if (!found) return fail(410, "pending_gone", ACCOUNT_MESSAGES.pendingGone);
  const wanted =
    "accounts" in input
      ? input.accounts
      : input.externalIds.map((externalId) => ({ externalId, apps: input.apps, company: input.company }));
  const network = found.row.network;
  const chosen = found.targets.flatMap((target) => {
    const links = wanted.find((w) => w.externalId === target.externalId);
    return links ? [{ target, links }] : [];
  });
  if (chosen.length === 0) return fail(422, "choose_one", ACCOUNT_MESSAGES.chooseOne);

  // Every choice is checked before the first one is saved.
  const ready: {
    target: Target;
    links: LinkInput;
    existing: typeof socialAccounts.$inferSelect | undefined;
  }[] = [];
  for (const { target, links } of chosen) {
    if (links.apps.length === 0 && !links.company) return fail(422, "link_one", ACCOUNT_MESSAGES.linkOne);
    const checked = await validateLinks(deps, scope, links);
    if (!checked.ok) return checked;
    const [existing] = await deps.db
      .select()
      .from(socialAccounts)
      .where(and(eq(socialAccounts.network, network), eq(socialAccounts.externalId, target.externalId)));
    if (existing && existing.status !== "disconnected") {
      const current = (
        await deps.db.select().from(socialAccountApps).where(eq(socialAccountApps.accountId, existing.id))
      ).map((l) => l.appSlug);
      if (!visibleTo(scope, current)) return fail(403, "no_access", ACCOUNT_MESSAGES.noAccess);
    }
    ready.push({ target, links, existing });
  }

  const saved: string[] = [];
  for (const { target, links, existing } of ready) {
    const values = {
      targetKind: target.kind,
      name: target.name,
      handle: target.handle,
      pictureUrl: target.pictureUrl,
      status: "connected" as const,
      credentialsEnc: sealCredentials(deps.box, target.credentials),
      tokenExpiresAt: target.credentials.expiresAt ? new Date(target.credentials.expiresAt) : null,
      scopes: target.scopes,
      connectedBy: actor.memberId,
      queuePaused: false,
      updatedAt: nowOf(deps),
    };
    let accountId: string;
    if (existing) {
      accountId = existing.id;
      await deps.db.update(socialAccounts).set(values).where(eq(socialAccounts.id, accountId));
      if (existing.status !== "connected") await resumeAccountQueue(deps, accountId);
      const linked = await setLinks(deps, scope, accountId, links);
      if (!linked.ok) return linked;
    } else {
      const created = await addAccount(
        deps,
        { network, externalId: target.externalId, ...values, company: links.company },
        links.apps,
      );
      if (!created) return fail(422, "app_not_found", ACCOUNT_MESSAGES.appNotFound);
      accountId = created;
    }
    saved.push(accountId);
    await record(deps.db, {
      action: existing ? "account.reconnected" : "account.connected",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: "social_account",
      targetId: accountId,
      targetLabel: target.name,
      ip: actor.ip ?? null,
      details: { network, kind: target.kind, reconnect: !!existing },
    });
  }
  await deps.db.delete(pendingConnections).where(eq(pendingConnections.id, input.id));
  const views = (await Promise.all(saved.map((id) => getAccountView(deps, scope, id)))).filter(
    (v): v is AccountView => v !== null,
  );
  return { ok: true, accounts: views };
}

/** A new account with exactly the chosen links, or nothing at all when one of the apps was removed meanwhile. */
async function addAccount(
  deps: AccountDeps,
  values: typeof socialAccounts.$inferInsert,
  apps: readonly string[],
): Promise<string | null> {
  try {
    return await deps.db.transaction(async (tx) => {
      const [created] = await tx.insert(socialAccounts).values(values).returning({ id: socialAccounts.id });
      if (!(await linkApps(tx, created!.id, [...new Set(apps)]))) throw new AppGone();
      return created!.id;
    });
  } catch (error) {
    if (!(error instanceof AppGone)) throw error;
    return null;
  }
}
