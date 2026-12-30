import { record } from "@studio/core/activity/record";
import { AI_PROVIDERS, isAiProviderId } from "@studio/core/ai/catalogue";
import { usableKeys, type AiDeps } from "@studio/core/ai/connection";
import { knownApps, lockApp } from "@studio/core/apps/lock";
import type { Db } from "@studio/core/db/client";
import { autopilotRules, ideas } from "@studio/core/db/schema";
import { getSkill } from "@studio/core/plan/skills";
import { authorize, type GuardSession } from "@studio/core/rbac/authorize";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import type { AccountDeps } from "../accounts/types";
import { MEDIA_LIMITS } from "../media-limits";
import { failure, type Failure } from "../publishing/types";
import { AUTOPILOT_MESSAGES as M } from "./messages";

export type AutopilotRule = typeof autopilotRules.$inferSelect;
export const LEAD_DAYS = { min: 1, max: 14, standard: 2 } as const;

/** The rule of an app, or the one for ideas without an app. */
export const ruleOf = (appSlug: string | null) =>
  appSlug === null ? isNull(autopilotRules.appSlug) : eq(autopilotRules.appSlug, appSlug);

/** Autopilot writes social posts with an AI key, so it takes both permissions, for the app in question. */
export function mayRunAutopilot(session: GuardSession, appSlug: string | null): boolean {
  const options = { app: appSlug, mutation: true };
  return authorize(session, "social.draft", options).ok && authorize(session, "ai.use", options).ok;
}

/** The rules the member may see: those of the apps they work on, and the one for ideas without an app. */
export async function listAutopilotRules(db: Db, session: GuardSession): Promise<AutopilotRule[]> {
  if (!authorize(session, "social.draft").ok) return [];
  const scope = session.member.appScope;
  return db
    .select()
    .from(autopilotRules)
    .where(
      scope === null
        ? undefined
        : scope.length > 0
          ? or(isNull(autopilotRules.appSlug), inArray(autopilotRules.appSlug, scope))
          : isNull(autopilotRules.appSlug),
    );
}

export type RuleInput = {
  appSlug: string | null;
  allIdeas: boolean;
  accountIds: string[];
  skillId: string | null;
  provider: string;
  leadDays: number;
  direct: boolean;
};
type Options = { ip?: string | null };

const log = (
  db: Pick<Db, "insert">,
  session: GuardSession,
  action: "autopilot.on" | "autopilot.off",
  appSlug: string | null,
  options: Options,
  details?: Record<string, unknown>,
) =>
  record(db, {
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    action,
    targetType: "autopilot",
    targetId: appSlug ?? "none",
    appSlug,
    ...(details ? { details } : {}),
  });

/**
 * Saves how Autopilot works for an app and switches it on. From then on it writes with the permissions of this member
 * and the AI key they use, their own or the team's. Ideas it failed on are tried again.
 */
export async function saveAutopilotRule(
  deps: { accounts: AccountDeps; ai: Pick<AiDeps, "db" | "envModel"> },
  session: GuardSession,
  input: RuleInput,
  options: Options = {},
): Promise<{ ok: true } | Failure> {
  const db = deps.accounts.db;
  const { appSlug } = input;
  if (
    appSlug !== null &&
    (!mayRunAutopilot(session, appSlug) || (await knownApps(db, [appSlug])).length === 0)
  )
    return failure(404, "app_not_found", M.appNotFound);
  if (!mayRunAutopilot(session, appSlug)) return failure(403, "forbidden", M.forbidden);
  if (input.direct && !authorize(session, "social.schedule", { app: appSlug }).ok)
    return failure(403, "direct_forbidden", M.directForbidden);
  if (!Number.isInteger(input.leadDays) || input.leadDays < LEAD_DAYS.min || input.leadDays > LEAD_DAYS.max)
    return failure(400, "lead_days", M.leadDays);

  const visible = new Map((await listAccounts(deps.accounts, session.member.appScope)).map((a) => [a.id, a]));
  const accountIds = [...new Set(input.accountIds)];
  if (accountIds.length === 0) return failure(400, "accounts_needed", M.accountsNeeded);
  for (const id of accountIds) {
    const account = visible.get(id);
    if (!account) return failure(404, "account_not_found", M.accountGone);
    if (MEDIA_LIMITS[account.network].requiresMedia)
      return failure(400, "needs_media", M.needsMedia(account.network));
  }
  if (!(await reachesAccounts(deps.accounts, session, appSlug)))
    return failure(403, "other_accounts", M.otherAccounts);

  if (input.skillId) {
    const skill = await getSkill(db, session, input.skillId);
    if (!skill || skill.kind === "blog" || (skill.appSlug !== null && skill.appSlug !== appSlug))
      return failure(404, "skill_not_found", M.skillNotFound);
  }
  if (!isAiProviderId(input.provider)) return failure(400, "provider_unknown", M.noKey("this provider"));
  const { name } = AI_PROVIDERS[input.provider];
  const key = (await usableKeys(deps.ai, session.member.id)).connected.find(
    (c) => c.provider === input.provider,
  );
  if (!key) return failure(409, "not_connected", M.noKey(name));
  if (!key.model) return failure(409, "no_model", M.noModel(name));

  const values = {
    enabled: true,
    allIdeas: input.allIdeas,
    accountIds,
    skillId: input.skillId,
    memberId: session.member.id,
    provider: input.provider,
    leadDays: input.leadDays,
    direct: input.direct,
    updatedAt: new Date(),
  };
  return db.transaction(async (tx) => {
    if (appSlug !== null && !(await lockApp(tx, appSlug)))
      return failure(404, "app_not_found", M.appNotFound);
    await tx
      .insert(autopilotRules)
      .values({ appSlug, ...values })
      .onConflictDoUpdate({ target: autopilotRules.appSlug, set: values });
    await tx
      .update(ideas)
      .set({ autopilotState: null, autopilotError: null, autopilotAt: null })
      .where(
        and(
          appSlug === null ? isNull(ideas.appSlug) : eq(ideas.appSlug, appSlug),
          eq(ideas.autopilotState, "failed"),
        ),
      );
    await log(tx, session, "autopilot.on", appSlug, options, {
      allIdeas: input.allIdeas,
      direct: input.direct,
      provider: name,
      accounts: accountIds.length,
    });
    return { ok: true as const };
  });
}

/** Whether the member works on every account the present rule posts to. Someone who does not cannot replace it. */
async function reachesAccounts(
  accounts: AccountDeps,
  session: GuardSession,
  appSlug: string | null,
): Promise<boolean> {
  if (session.member.appScope === null) return true;
  const [present] = await accounts.db.select().from(autopilotRules).where(ruleOf(appSlug));
  if (!present) return true;
  const mine = new Set((await listAccounts(accounts, session.member.appScope)).map((a) => a.id));
  const there = new Set((await listAccounts(accounts, null)).map((a) => a.id));
  return present.accountIds.every((id) => mine.has(id) || !there.has(id));
}

/** Switches Autopilot off for an app. Posts it already wrote stay where they are. */
export async function switchAutopilotOff(
  db: Db,
  session: GuardSession,
  appSlug: string | null,
  options: Options = {},
): Promise<{ ok: true } | Failure> {
  if (!authorize(session, "social.draft", { app: appSlug }).ok) return failure(404, "not_found", M.notFound);
  const [changed] = await db
    .update(autopilotRules)
    .set({ enabled: false, updatedAt: new Date() })
    .where(and(ruleOf(appSlug), eq(autopilotRules.enabled, true)))
    .returning({ id: autopilotRules.id });
  if (!changed) return failure(404, "not_found", M.notFound);
  await log(db, session, "autopilot.off", appSlug, options);
  return { ok: true };
}
