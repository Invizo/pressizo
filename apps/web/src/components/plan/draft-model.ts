import { composeRequest, type PlanAction } from "@studio/core/ai/instructions";
import type { PlanKind } from "@studio/core/plan/access";
import { ideaBrief } from "@studio/core/plan/brief";
import { splitOutline, withOutline, type OutlinePoint, type SuggestedIdea } from "@studio/core/plan/outline";
import { textLimit } from "@studio/networks/adapters/limits";
import type { NetworkId } from "@studio/networks/media-limits";
import { planText } from "../../lib/plan-text";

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

/** The posts AI can write from an idea. */
export type DraftTarget = "blog_post" | "social_post";
export type May = { blog: boolean; social: boolean };

/** What can be drafted: what the idea is for and the member may write, unless the post exists already. */
export function draftTargets(idea: DraftIdea, can: May): DraftTarget[] {
  const targets: DraftTarget[] = [];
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

const OUTLINE_OF = { blog_post: "blog_outline", social_post: "social_outline" } as const;

type AskBody = {
  action: PlanAction;
  app: string | undefined;
  text: string;
  skill?: string | undefined;
  instruction?: string | undefined;
  maxChars?: number | undefined;
};
/** `body` goes to /api/ai/suggest, `shown` is what the person reads before sending it. */
export type AiRequest = { body: AskBody; shown: ReturnType<typeof composeRequest> };
const request = (body: AskBody): AiRequest => ({ body, shown: composeRequest(body) });
const paragraphs = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

/** The request for an outline of the post, or for its text. With `points` the text follows that outline. */
export function draftRequest(input: {
  idea: DraftIdea;
  target: DraftTarget;
  outline?: boolean | undefined;
  points?: readonly OutlinePoint[] | undefined;
  skill?: string | undefined;
  instruction?: string | undefined;
  networks?: readonly NetworkId[] | undefined;
}): AiRequest {
  const { idea, target, outline, points } = input;
  const text = outline
    ? splitOutline(idea.text).idea
    : points
      ? withOutline(idea.text, points)
      : idea.text.trim();
  return request({
    action: outline ? OUTLINE_OF[target] : target,
    app: idea.appSlug ?? undefined,
    text: ideaBrief(text, idea),
    skill: input.skill?.trim() || undefined,
    instruction: input.instruction?.trim() || undefined,
    maxChars: target === "social_post" && !outline ? textLimit(input.networks ?? []) : undefined,
  });
}

/** The request for a list of ideas about a theme. */
export const ideaListRequest = (input: {
  theme: string;
  kind: PlanKind;
  app: { slug: string; name: string } | null;
}): AiRequest =>
  request({
    action: "idea_list",
    app: input.app?.slug,
    text: paragraphs(
      input.theme.trim(),
      [input.app ? `App: ${input.app.name}` : "", `Write them as: ${planText.kinds[input.kind]}`]
        .filter(Boolean)
        .join("\n"),
    ),
  });

/** The text of a new idea made from a suggestion. */
export const suggestionText = ({ title, note }: SuggestedIdea): string => paragraphs(title, note);
