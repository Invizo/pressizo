import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { AI_PROVIDERS, isAiProviderId } from "@studio/core/ai/catalogue";
import { ownKeys, readKey, type AiDeps } from "@studio/core/ai/connection";
import { composeRequest } from "@studio/core/ai/instructions";
import { AiError } from "@studio/core/ai/provider";
import { formatInZone, todayIn } from "@studio/core/blog/time";
import { apps, autopilotRules, ideas, writingSkills } from "@studio/core/db/schema";
import { logger } from "@studio/core/logging/logger";
import { notify } from "@studio/core/notifications/notify";
import { ideaBrief } from "@studio/core/plan/brief";
import { ideaPlainText } from "@studio/core/plan/idea-text";
import type { IdeaRow } from "@studio/core/plan/ideas";
import { consume, LIMITS } from "@studio/core/rate-limit/limiter";
import { authorize, type GuardSession } from "@studio/core/rbac/authorize";
import { memberSession } from "@studio/core/rbac/member-session";
import { and, asc, eq, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { listAccounts, type AccountView } from "../accounts/accounts";
import { NETWORK_LIMITS, textLimit } from "../adapters/limits";
import { convertIdeaToSocial, freeTimeForIdea, scheduleIdeaSocial } from "../publishing/idea-social";
import { checkSocialPost } from "../publishing/posts";
import { nowOf, type PublishDeps } from "../publishing/types";
import { AUTOPILOT_AI_REASONS, AUTOPILOT_MESSAGES as M } from "./messages";
import { mayRunAutopilot, ruleOf, type AutopilotRule } from "./rules";

export type AutopilotDeps = PublishDeps & { ai: AiDeps; timeZone: string };

/** Longer than two answers of the slowest AI service take. */
const STALE_MS = 15 * 60_000;
const PER_SWEEP = 20;

/** Ideas Autopilot has to write now: planned, near enough, not past, and neither tried nor written yet. */
const dueWhere = (today: string) =>
  and(
    eq(autopilotRules.enabled, true),
    ne(ideas.kind, "blog"),
    isNull(ideas.socialPostId),
    isNull(ideas.autopilotState),
    sql`coalesce(${ideas.autopilot}, ${autopilotRules.allIdeas})`,
    sql`${ideas.plannedOn} - ${autopilotRules.leadDays} <= ${today}::date`,
    // An idea for some time in a month carries the 1st of it.
    sql`${ideas.plannedOn} >= case when ${ideas.plannedExact} then ${today}::date else date_trunc('month', ${today}::date)::date end`,
  );
const ruleOfIdea = sql`${autopilotRules.appSlug} is not distinct from ${ideas.appSlug}`;

export async function dueAutopilotIdeas(deps: AutopilotDeps): Promise<string[]> {
  const rows = await deps.media.db
    .select({ id: ideas.id })
    .from(ideas)
    .innerJoin(autopilotRules, ruleOfIdea)
    .where(dueWhere(todayIn(deps.timeZone, nowOf(deps))))
    .orderBy(asc(ideas.plannedOn), asc(ideas.createdAt))
    .limit(PER_SWEEP);
  return rows.map((r) => r.id);
}

type Claim = { idea: IdeaRow; rule: AutopilotRule; at: Date };

async function claimIdea(deps: AutopilotDeps, id: string): Promise<Claim | null> {
  const db = deps.media.db;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ idea: ideas, rule: autopilotRules })
      .from(ideas)
      .innerJoin(autopilotRules, ruleOfIdea)
      .where(and(eq(ideas.id, id), dueWhere(todayIn(deps.timeZone, nowOf(deps)))))
      .for("update", { of: ideas });
    if (!row) return null;
    const at = nowOf(deps);
    await tx.update(ideas).set({ autopilotState: "writing", autopilotAt: at }).where(eq(ideas.id, id));
    return { ...row, at };
  });
}

const held = (claim: Claim) =>
  and(eq(ideas.id, claim.idea.id), eq(ideas.autopilotState, "writing"), eq(ideas.autopilotAt, claim.at));

/** Ends the try. False when the idea was changed or deleted meanwhile, so the try no longer counts. */
async function settle(
  deps: AutopilotDeps,
  claim: Claim,
  state: "written" | "failed" | null,
  error: string | null = null,
): Promise<boolean> {
  const rows = await deps.media.db
    .update(ideas)
    .set({ autopilotState: state, autopilotError: error, autopilotAt: state ? nowOf(deps) : null })
    .where(held(claim))
    .returning({ id: ideas.id });
  return rows.length > 0;
}

/** Whether the idea and the rule are still what the text was written from. */
async function stillWanted(deps: AutopilotDeps, claim: Claim): Promise<boolean> {
  const [row] = await deps.media.db
    .select({ id: ideas.id })
    .from(ideas)
    .innerJoin(autopilotRules, ruleOfIdea)
    .where(
      and(
        held(claim),
        isNull(ideas.socialPostId),
        eq(autopilotRules.enabled, true),
        eq(autopilotRules.updatedAt, claim.rule.updatedAt),
      ),
    );
  return !!row;
}

/** A reason to stop, in words for the people who plan. */
class Stop extends Error {}

const nameOf = (idea: IdeaRow) => shortLabel(ideaPlainText(idea.text));
const planLink = (idea: IdeaRow) => `/plan?view=board&month=${idea.plannedOn!.slice(0, 7)}`;

async function tellFailure(deps: AutopilotDeps, idea: IdeaRow, memberId: string | null, reason: string) {
  for (const to of new Set([memberId, idea.createdBy]))
    if (to)
      await notify(deps.media.db, {
        memberId: to,
        kind: "autopilot.failed",
        message: M.failed(nameOf(idea), reason),
        link: planLink(idea),
      });
}

type Ready = { session: GuardSession; accounts: AccountView[]; ask: (over?: string) => Promise<string> };

/** Everything that can be known before the AI is asked, so nobody pays for a text that cannot go out. */
async function prepare(deps: AutopilotDeps, { idea, rule }: Claim): Promise<Ready> {
  const db = deps.media.db;
  const session = rule.memberId ? await memberSession(db, rule.memberId) : null;
  if (!session) throw new Stop(M.memberGone);
  if (!mayRunAutopilot(session, idea.appSlug)) throw new Stop(M.memberMayNot);

  const accounts = (await listAccounts(deps.accounts, session.member.appScope)).filter((a) =>
    rule.accountIds.includes(a.id),
  );
  if (accounts.length === 0) throw new Stop(M.accountsGone);
  const broken = accounts.filter((a) => a.status !== "connected").map((a) => a.name);
  if (broken.length > 0) throw new Stop(M.reconnect(broken.join(", ")));
  const ids = accounts.map((a) => a.id);
  if (!(await freeTimeForIdea(deps, idea, ids, deps.timeZone))) throw new Stop(M.noTime);

  if (!isAiProviderId(rule.provider)) throw new Stop(M.keyGone(rule.provider));
  const provider = rule.provider;
  const { name } = AI_PROVIDERS[provider];
  const key = await readKey(deps.ai, session.member.id, provider);
  if (!key.ok) throw new Stop(M.keyGone(name));
  const { connected } = await ownKeys(deps.ai, session.member.id);
  const model = connected.find((c) => c.provider === provider)?.model;
  if (!model) throw new Stop(M.modelGone(name));

  const skillId = idea.skillId ?? rule.skillId;
  const [skill] = skillId
    ? await db
        .select({ text: writingSkills.instructions })
        .from(writingSkills)
        .where(eq(writingSkills.id, skillId))
    : [];
  const [app] = idea.appSlug
    ? await db.select({ name: apps.name }).from(apps).where(eq(apps.slug, idea.appSlug))
    : [];
  const limit = textLimit(accounts.map((a) => a.network));
  return {
    session,
    accounts,
    async ask(over) {
      const sent = composeRequest({
        action: "social_post",
        text: ideaBrief(idea.text.trim(), { appName: app?.name ?? null, topics: idea.topics }),
        skill: skill?.text,
        maxChars: limit,
        ...(over && limit
          ? { turns: [{ answer: over, ask: `Shorten it to under ${Math.floor(limit * 0.85)} characters.` }] }
          : {}),
      });
      const base = {
        event: "autopilot.ask",
        memberId: session.member.id,
        ideaId: idea.id,
        provider,
        textChars: sent.messages.reduce((sum, m) => sum + m.text.length, 0),
      };
      try {
        const text = await deps.ai.providers[provider].complete({
          credential: key.key,
          model,
          instruction: sent.instruction,
          messages: sent.messages,
        });
        logger().info({ ...base, ok: true, resultChars: text.length }, "autopilot asked for a text");
        return text.trim();
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger().warn({ ...base, ok: false, kind: error.kind }, "autopilot got no text");
        throw new Stop(AUTOPILOT_AI_REASONS[error.kind](name));
      }
    },
  };
}

const postOf = (mainText: string, accountIds: string[]) => ({
  mainText,
  link: null,
  mediaIds: [],
  variants: {},
  accountIds,
});

/** The text for the post. One that is too long for a network is shortened once. */
async function writeText(deps: AutopilotDeps, { session, accounts, ask }: Ready): Promise<string> {
  const ids = accounts.map((a) => a.id);
  let text = await ask();
  if (accounts.some((a) => NETWORK_LIMITS[a.network].text.count(text) > NETWORK_LIMITS[a.network].text.max))
    text = await ask(text);
  const checked = await checkSocialPost(deps, session, postOf(text, ids));
  if (!checked.ok) throw new Stop(checked.message);
  if (!checked.check.ok) {
    const problems = [...new Set(checked.check.problems.map((p) => p.message))];
    throw new Stop(M.doesNotFit(problems.join(" ")));
  }
  return text;
}

/** Publishing without approval takes the switch, and that permission for its member and for who wrote the idea. */
async function mayGoDirect(
  deps: AutopilotDeps,
  session: GuardSession,
  { idea, rule }: Claim,
): Promise<boolean> {
  const may = (s: GuardSession | null) => authorize(s, "social.schedule", { app: idea.appSlug }).ok;
  if (!rule.direct || !may(session) || !idea.updatedBy) return false;
  return may(await memberSession(deps.media.db, idea.updatedBy));
}

export type AutopilotOutcome =
  | { done: "written"; status: "queued" | "waiting_approval"; at: Date }
  | { done: "failed"; reason: string }
  /** Not due any more, changed while it was written, or put off to a later sweep. */
  | { done: "skipped" };

/**
 * Writes the social post of one idea with AI and gives it the first free posting time of the planned period. It then
 * waits for approval, unless the rule publishes directly. Whatever goes wrong, nothing is published: the idea keeps
 * the reason, and its author and the member behind the rule are told once.
 */
export async function writeIdeaPost(deps: AutopilotDeps, ideaId: string): Promise<AutopilotOutcome> {
  const db = deps.media.db;
  const claim = await claimIdea(deps, ideaId);
  if (!claim) return { done: "skipped" };
  const { idea, rule } = claim;
  let drafted = false;
  try {
    const ready = await prepare(deps, claim);
    const { session, accounts } = ready;
    const limit = await consume(db, LIMITS.aiSuggest, session.member.id, nowOf(deps));
    if (!limit.allowed) {
      await settle(deps, claim, null);
      return { done: "skipped" };
    }
    const text = await writeText(deps, ready);
    if (!(await stillWanted(deps, claim))) {
      await settle(deps, claim, null);
      return { done: "skipped" };
    }
    const accountIds = accounts.map((a) => a.id);
    const made = await convertIdeaToSocial(deps, session, idea.id, { draft: { text, accountIds } });
    if (!made.ok) throw new Stop(made.message);
    if (made.existing) {
      await settle(deps, claim, null);
      return { done: "skipped" };
    }
    drafted = true;
    const hold = !(await mayGoDirect(deps, session, claim));
    const booked = await scheduleIdeaSocial(deps, session, idea.id, deps.timeZone, { hold });
    if (!booked.ok) throw new Stop(booked.code === "no_planned_time" ? M.noTime : booked.message);

    await settle(deps, claim, "written");
    await record(db, {
      memberId: session.member.id,
      actorEmail: session.member.email,
      actorName: session.member.name,
      ip: null,
      action: "autopilot.written",
      targetType: "social_post",
      targetId: made.id,
      targetLabel: nameOf(idea),
      appSlug: idea.appSlug,
      details: { status: booked.status, at: booked.at.toISOString() },
    });
    const when = formatInZone(booked.at, deps.timeZone);
    await notify(db, {
      memberId: session.member.id,
      kind: "autopilot.written",
      message: booked.status === "queued" ? M.queued(nameOf(idea), when) : M.waiting(nameOf(idea), when),
      link: "/queue",
    });
    return { done: "written", status: booked.status, at: booked.at };
  } catch (error) {
    if (!(error instanceof Stop))
      logger().error(
        { event: "autopilot.crashed", ideaId: idea.id, err: error },
        "autopilot stopped on an error",
      );
    const why = error instanceof Stop ? error.message : M.unexpected;
    const reason = drafted ? M.draftKept(why) : why;
    if (await settle(deps, claim, "failed", reason)) await tellFailure(deps, idea, rule.memberId, reason);
    return { done: "failed", reason };
  }
}

/** Ends tries that a stopped worker left behind. They are not repeated by themselves: the AI may have been paid. */
export async function endStaleTries(deps: AutopilotDeps): Promise<number> {
  const db = deps.media.db;
  const now = nowOf(deps);
  const rows = await db
    .update(ideas)
    .set({ autopilotState: "failed", autopilotError: M.stopped, autopilotAt: now })
    .where(
      and(
        eq(ideas.autopilotState, "writing"),
        isNotNull(ideas.autopilotAt),
        lt(ideas.autopilotAt, new Date(now.getTime() - STALE_MS)),
      ),
    )
    .returning();
  for (const idea of rows) {
    const [rule] = await db
      .select({ memberId: autopilotRules.memberId })
      .from(autopilotRules)
      .where(ruleOf(idea.appSlug));
    await tellFailure(deps, idea, rule?.memberId ?? null, M.stopped);
  }
  return rows.length;
}
