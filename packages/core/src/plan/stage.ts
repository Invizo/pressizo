import type { postStatus, socialPostStatus } from "../db/schema";

type BlogStatus = (typeof postStatus.enumValues)[number];
type SocialStatus = (typeof socialPostStatus.enumValues)[number];

export const STAGES = ["idea", "drafting", "scheduled", "published", "failed"] as const;
export type Stage = (typeof STAGES)[number];

const BLOG: Record<BlogStatus, Stage> = {
  hidden: "drafting",
  in_review: "drafting",
  scheduled: "scheduled",
  visible: "published",
  failed: "failed",
};
const SOCIAL: Record<SocialStatus, Stage> = {
  draft: "drafting",
  waiting_approval: "drafting",
  queued: "scheduled",
  publishing: "scheduled",
  published: "published",
  partly_failed: "failed",
  failed: "failed",
  missed: "failed",
};

/** The stage that asks for the most work comes first. */
const BY_WORK: readonly Stage[] = ["failed", "drafting", "scheduled", "published"];

/** Where an idea stands, read from the posts made from it, so nobody has to keep a status by hand. */
export function ideaStage(blog: BlogStatus | undefined, social: SocialStatus | undefined): Stage {
  const stages = [blog && BLOG[blog], social && SOCIAL[social]];
  return BY_WORK.find((s) => stages.includes(s)) ?? "idea";
}

/** How many ideas are at each stage past the first one; a stage nobody is at is left out. */
export const stageCounts = (ideas: readonly { stage: Stage }[]) =>
  STAGES.filter((s) => s !== "idea")
    .map((stage) => ({ stage, count: ideas.filter((i) => i.stage === stage).length }))
    .filter((c) => c.count > 0);

/** The lanes of the plan by stage. A post that failed waits among the scheduled ones, first and marked. */
export const LANES = ["idea", "drafting", "scheduled", "published"] as const;
export type Lane = (typeof LANES)[number];
export const laneOf = (stage: Stage): Lane => (stage === "failed" ? "scheduled" : stage);

/** Ideas in their lanes: the soonest planned first and those without a month last, but the latest published first. */
export function arrangeStages<T extends { stage: Stage; plannedOn: string | null }>(
  ideas: readonly T[],
): { lane: Lane; ideas: T[] }[] {
  return LANES.map((lane) => ({
    lane,
    ideas: ideas
      .filter((i) => laneOf(i.stage) === lane)
      .sort((a, b) => {
        const failed = Number(b.stage === "failed") - Number(a.stage === "failed");
        if (failed !== 0) return failed;
        if (!a.plannedOn || !b.plannedOn) return Number(!a.plannedOn) - Number(!b.plannedOn);
        return a.plannedOn.localeCompare(b.plannedOn) * (lane === "published" ? -1 : 1);
      }),
  }));
}
