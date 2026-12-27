import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { ideas, socialPosts } from "@studio/core/db/schema";
import { planSlot } from "@studio/core/schedule/plan-slot";
import { ideaPlainText } from "@studio/core/plan/idea-text";
import { getIdea, IDEA_MESSAGES, type IdeaRow } from "@studio/core/plan/ideas";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { eq } from "drizzle-orm";
import { slotsForAccount, takenMoments } from "../schedule/slots";
import { scheduleSocialPost } from "./approval";
import { PUBLISH_MESSAGES } from "./messages";
import { loadVisiblePost, saveSocialPost } from "./posts";
import { failure, nowOf, type Failure, type PublishDeps } from "./types";

export type IdeaToSocial = { ok: true; id: string; existing: boolean } | Failure;

/**
 * Turns an idea into a draft social post and links the idea to it. The post holds the reviewed `draft` when there is
 * one, else the idea as plain text without accounts. Nothing is sent. Asking again opens the same post instead of
 * making a second one.
 */
export async function convertIdeaToSocial(
  deps: PublishDeps,
  session: GuardSession,
  ideaId: string,
  options: { ip?: string | null; draft?: { text: string; accountIds: string[] } } = {},
): Promise<IdeaToSocial> {
  const db = deps.media.db;
  const idea = await getIdea(db, session, ideaId);
  if (!idea) return failure(404, "not_found", IDEA_MESSAGES.notFound);
  if (idea.socialPostId) {
    const [post] = await db
      .select({ id: socialPosts.id })
      .from(socialPosts)
      .where(eq(socialPosts.id, idea.socialPostId));
    if (post) return { ok: true, id: post.id, existing: true };
  }
  const saved = await saveSocialPost(
    deps,
    session,
    {
      mainText: options.draft?.text ?? ideaPlainText(idea.text),
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: options.draft?.accountIds ?? [],
    },
    { ip: options.ip },
  );
  if (!saved.ok) return saved;
  await db.update(ideas).set({ socialPostId: saved.id, updatedAt: new Date() }).where(eq(ideas.id, ideaId));
  await record(db, {
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    action: "idea.converted",
    targetType: "idea",
    targetId: ideaId,
    targetLabel: shortLabel(ideaPlainText(idea.text)),
    appSlug: idea.appSlug,
    details: { to: "social_post", id: saved.id },
  });
  return { ok: true, id: saved.id, existing: false };
}

export type IdeaScheduled = { ok: true; status: "queued" | "waiting_approval"; at: Date } | Failure;

/** The first posting time that is free on these accounts in the period the idea is planned for. */
export async function freeTimeForIdea(
  deps: PublishDeps,
  idea: Pick<IdeaRow, "plannedOn" | "plannedExact">,
  accountIds: string[],
  zone: string,
  exceptPostId?: string,
): Promise<Date | null> {
  const slots = await Promise.all(accountIds.map((id) => slotsForAccount(deps.accounts, id)));
  return planSlot({
    now: nowOf(deps),
    plannedOn: idea.plannedOn,
    plannedExact: idea.plannedExact,
    slots: [...new Set(slots.flat())],
    zone,
    taken: await takenMoments(deps.accounts, accountIds, exceptPostId),
  });
}

/**
 * Schedules the draft made from an idea for the first posting time that is free on its accounts in the period the
 * idea is planned for. The rules are those of the composer: the same checks, and approval for members who may not
 * schedule or when `hold` asks for it. When it fails the post stays a draft.
 */
export async function scheduleIdeaSocial(
  deps: PublishDeps,
  session: GuardSession,
  ideaId: string,
  zone: string,
  options: { ip?: string | null; hold?: boolean } = {},
): Promise<IdeaScheduled> {
  const idea = await getIdea(deps.media.db, session, ideaId);
  const found = idea?.socialPostId ? await loadVisiblePost(deps, session, idea.socialPostId) : null;
  if (!idea || !found) return failure(404, "not_found", IDEA_MESSAGES.notFound);
  const accountIds = found.deliveries.map((d) => d.accountId);
  if (accountIds.length === 0) return failure(400, "no_accounts", PUBLISH_MESSAGES.noAccounts);
  const at = await freeTimeForIdea(deps, idea, accountIds, zone, found.post.id);
  if (!at) return failure(409, "no_planned_time", IDEA_MESSAGES.noPlannedTime);
  const result = await scheduleSocialPost(deps, session, found.post.id, {
    at,
    ip: options.ip,
    hold: options.hold,
  });
  return result.ok ? { ok: true, status: result.status, at } : result;
}
