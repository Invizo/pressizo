import type { PlanView } from "@studio/core/plan/periods";
import type { IdeaDraft } from "./idea-fields";

/** What the plan on screen shows: its period and its filters. */
export type Shown = {
  view: PlanView;
  month: string;
  app: string;
  topic: string;
  kind: "" | "blog" | "social";
};

export function planHref(s: Shown): string {
  const query = new URLSearchParams({ view: s.view, month: s.month });
  if (s.app) query.set("app", s.app);
  if (s.topic) query.set("topic", s.topic);
  if (s.kind) query.set("kind", s.kind);
  return `/plan?${query.toString()}`;
}

/** The plan with this idea in it: its month, and no filter that leaves it out. */
export function shownWith(s: Shown, idea: IdeaDraft): Shown {
  const topics = idea.topics.split(",").map((x) => x.trim().toLowerCase());
  return {
    ...s,
    month: idea.month || s.month,
    app: s.app === idea.app ? s.app : "",
    topic: topics.includes(s.topic) ? s.topic : "",
    kind: idea.kind === "both" || idea.kind === s.kind ? s.kind : "",
  };
}
