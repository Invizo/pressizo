"use client";

import { Field, Input, selectClass } from "@studio/ui";
import type { PlanKind } from "@studio/core/plan/access";
import { dayOptions, dayTitle, monthName, monthOptions } from "@studio/core/plan/periods";
import { planText as t } from "../../lib/plan-text";
import { skillsFor, type SkillOption } from "./draft-model";

export type IdeaDraft = {
  /** Markdown. */
  text: string;
  kind: PlanKind;
  app: string;
  /** "2027-03", or "" for no month yet. */
  month: string;
  /** "2027-03-14", or "" for any day of the month. */
  day: string;
  topics: string;
  /** The id of a writing skill, or "". */
  skill: string;
};

/** The body the ideas API takes. */
export const ideaBody = (d: IdeaDraft) => ({
  text: d.text,
  kind: d.kind,
  appSlug: d.app || null,
  topics: d.topics
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean),
  plannedFor: d.day || d.month || null,
  skillId: d.skill || null,
});

/** What an idea is for, its app, date, topics and writing skill: the same fields for a new one and for one being changed. */
export function IdeaFields({
  id,
  draft,
  set,
  apps,
  kinds,
  skills,
  today,
  stored = null,
}: {
  id: string;
  draft: IdeaDraft;
  set: (patch: Partial<IdeaDraft>) => void;
  apps: { slug: string; name: string }[];
  /** The kinds the member may plan. */
  kinds: PlanKind[];
  skills: SkillOption[];
  /** The current day in the workspace time zone, as "2027-03-14". What is before it cannot be chosen. */
  today: string;
  /** The month or day the idea has now. It can be chosen even when it has passed. */
  stored?: string | null;
}) {
  const storedMonth = stored?.slice(0, 7) ?? "";
  const months = monthOptions(today.slice(0, 7), ...[draft.month, storedMonth].filter(Boolean));
  const choice = draft.month ? dayOptions(draft.month, today, stored) : { anyDay: true, days: [] };
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  // A skill that no longer fits the kind or the app is dropped with the change, so the list shows what is saved.
  const change = (patch: Partial<IdeaDraft>) => {
    const next = { ...draft, ...patch };
    const fits = skillsFor(skills, next.kind, next.app || null).some((s) => s.id === next.skill);
    set({ ...patch, skill: fits ? next.skill : "" });
  };
  const fitting = skillsFor(skills, draft.kind, draft.app || null);
  return (
    <div className="grid items-start gap-x-4 gap-y-3 @md:grid-cols-2 @3xl:grid-cols-3">
      <Field id={`${id}-kind`} label={t.kindLabel}>
        <select
          className={selectClass}
          value={draft.kind}
          onChange={(e) => change({ kind: e.target.value as PlanKind })}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {t.kinds[k]}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`${id}-app`} label={t.appLabel}>
        <select className={selectClass} value={draft.app} onChange={(e) => change({ app: e.target.value })}>
          <option value="">{t.noApp}</option>
          {apps.map((a) => (
            <option key={a.slug} value={a.slug}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${id}-month`} label={t.monthLabel}>
          <select
            className={selectClass}
            value={draft.month}
            onChange={(e) => {
              const month = e.target.value;
              const anyDay = !month || dayOptions(month, today, stored).anyDay;
              set({ month, day: anyDay ? "" : (stored ?? "") });
            }}
          >
            <option value="">{t.noMonth}</option>
            {years.map((year) => (
              <optgroup key={year} label={year}>
                {months
                  .filter((m) => m.startsWith(year))
                  .map((m) => (
                    <option key={m} value={m}>
                      {`${monthName(m)} ${year}`}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field id={`${id}-day`} label={t.dayLabel}>
          <select
            className={selectClass}
            value={draft.day}
            disabled={!draft.month}
            onChange={(e) => set({ day: e.target.value })}
          >
            {choice.anyDay ? <option value="">{t.anyDay}</option> : null}
            {choice.days.map((d) => (
              <option key={d} value={d}>
                {dayTitle(d)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field id={`${id}-topics`} label={t.topicsLabel} help={t.topicsHelp}>
        <Input value={draft.topics} onChange={(e) => set({ topics: e.target.value })} />
      </Field>
      {skills.length > 0 ? (
        <Field id={`${id}-skill`} label={t.skillLabel} help={t.skillHelp}>
          <select
            className={selectClass}
            value={draft.skill}
            onChange={(e) => set({ skill: e.target.value })}
          >
            <option value="">{t.noSkill}</option>
            {fitting.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
    </div>
  );
}
