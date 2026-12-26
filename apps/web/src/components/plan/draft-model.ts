import { composeRequest, type PlanAction } from "@studio/core/ai/instructions";
import type { PlanKind } from "@studio/core/plan/access";
import { NETWORK_LIMITS } from "@studio/networks/adapters/limits";
import type { NetworkId } from "@studio/networks/media-limits";

/** The part of an idea that an AI draft is made from. */
export type DraftIdea = {
  text: string;
  kind: PlanKind;
  appSlug: string | null;
  appName: string | null;
  topics: string[];
  postId: string | null;
  socialPostId: string | null;
};

export type SkillOption = {
  id: string;
  name: string;
  instructions: string;
  kind: PlanKind;
  appSlug: string | null;
};

/** What can be drafted: what the idea is for and the member may write, unless the post exists already. */
export function draftTargets(idea: DraftIdea, can: { blog: boolean; social: boolean }): PlanAction[] {
  const targets: PlanAction[] = [];
  if (can.blog && idea.kind !== "social" && idea.appSlug && !idea.postId) targets.push("blog_post");
  if (can.social && idea.kind !== "blog" && !idea.socialPostId) targets.push("social_post");
  return targets;
}

/** The skills that fit a kind of post and an app. For an idea that is for both, skills of either kind fit. */
export const skillsFor = <T extends SkillOption>(
  skills: readonly T[],
  kind: PlanKind,
  app: string | null,
): T[] =>
  skills.filter(
    (s) =>
      (kind === "both" || s.kind === "both" || s.kind === kind) && (s.appSlug === null || s.appSlug === app),
  );

/** The shortest text limit of the chosen networks, so one text fits all of them. */
export const textLimit = (networks: readonly NetworkId[]): number | undefined =>
  networks.length > 0 ? Math.min(...networks.map((n) => NETWORK_LIMITS[n].text.max)) : undefined;

/** The request for a draft: `body` goes to /api/ai/suggest, `shown` is what the person reads before sending it. */
export function draftRequest(input: {
  idea: DraftIdea;
  target: PlanAction;
  skill?: string | undefined;
  instruction?: string | undefined;
  networks?: readonly NetworkId[] | undefined;
}) {
  const { idea } = input;
  const about = [
    idea.appName ? `App: ${idea.appName}` : "",
    idea.topics.length > 0 ? `Topics: ${idea.topics.join(", ")}` : "",
  ].filter(Boolean);
  const maxChars = input.target === "social_post" ? textLimit(input.networks ?? []) : undefined;
  const body = {
    action: input.target,
    app: idea.appSlug ?? undefined,
    text: [idea.text.trim(), about.join("\n")].filter(Boolean).join("\n\n"),
    skill: input.skill?.trim() || undefined,
    instruction: input.instruction?.trim() || undefined,
    maxChars,
  };
  return { body, shown: composeRequest(body) };
}
