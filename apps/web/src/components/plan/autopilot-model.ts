import { addDays } from "@studio/core/calendar/days";
import { dayTitle, isPast, monthTitle } from "@studio/core/plan/periods";
import { autopilotText as t } from "../../lib/plan-text";

type Idea = {
  kind: string;
  plannedOn: string | null;
  plannedExact: boolean;
  socialPostId: string | null;
  autopilot: boolean | null;
  autopilotState: string | null;
  autopilotError: string | null;
};
type Rule = { enabled: boolean; allIdeas: boolean; leadDays: number; direct: boolean };

export type AutopilotNote = {
  tone: "plain" | "failed";
  text: string;
  /** What the button asks for, and the `autopilot` value it saves. Null: nothing to do now. */
  action: { word: string; value: boolean | null } | null;
  /** Whether "leave this idea out" is offered as well. */
  mayLeaveOut: boolean;
};

/** What Autopilot does with an idea, in words. Null where it has no part in it. */
export function autopilotNote(i: Idea, rule: Rule | undefined, today: string): AutopilotNote | null {
  if (!rule?.enabled || i.kind === "blog" || i.socialPostId) return null;
  const plain = (text: string, mayLeaveOut = true): AutopilotNote => ({
    tone: "plain",
    text,
    action: null,
    mayLeaveOut,
  });
  if (i.autopilotState === "writing") return plain(t.writing, false);
  if (!(i.autopilot ?? rule.allIdeas))
    return {
      ...plain(t.leftOut, false),
      action: { word: t.turnOn, value: rule.allIdeas ? null : true },
    };
  if (i.autopilotState === "failed")
    return {
      tone: "failed",
      text: t.failed(i.autopilotError ?? ""),
      action: { word: t.tryAgain, value: i.autopilot },
      mayLeaveOut: true,
    };
  if (i.autopilotState === "written")
    return { ...plain(t.postGone, false), action: { word: t.writeAgain, value: i.autopilot } };
  if (!i.plannedOn) return plain(t.noDate);
  if (isPast({ on: i.plannedOn, exact: i.plannedExact }, today)) return plain(t.past);
  const start = addDays(i.plannedOn, -rule.leadDays);
  const when = start <= today ? t.soon : t.onDay(`${dayTitle(start)} ${monthTitle(start.slice(0, 7))}`);
  return plain(rule.direct ? when : `${when} ${t.thenWaits}`);
}
