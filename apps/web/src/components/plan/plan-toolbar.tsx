"use client";

import { periodTitle, PLAN_VIEWS, shiftPeriod } from "@studio/core/plan/periods";
import type { Stage } from "@studio/core/plan/stage";
import { Badge, buttonClasses } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { planText as t } from "../../lib/plan-text";
import { filterBox, filterSelect, switchPart, toolbarLink } from "../toolbar-classes";
import { planHref, type Shown } from "./plan-link";

const TONE = {
  drafting: "info",
  scheduled: "ok",
  published: "neutral",
  failed: "crit",
  idea: "neutral",
} as const;

/** The period, the filters, the counts and the view switch of the plan. Filters apply as soon as they change. */
export function PlanToolbar({
  shown,
  thisMonth,
  apps,
  topics,
  showKind,
  total,
  stages,
  headingId,
}: {
  shown: Shown;
  thisMonth: string;
  apps: { slug: string; name: string }[];
  topics: string[];
  showKind: boolean;
  total: number;
  stages: { stage: Stage; count: number }[];
  headingId: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(shown);
  const go = (patch: Partial<Shown>) =>
    start(() => {
      const next = { ...chosen, ...patch };
      choose(next);
      router.push(planHref(next), { scroll: false });
    });
  const filtered = !!(shown.app || shown.topic || shown.kind);
  const here = periodTitle(shown.view, shown.month) === periodTitle(shown.view, thisMonth);
  const shift = (dir: -1 | 1) => planHref({ ...shown, month: shiftPeriod(shown.view, shown.month, dir) });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-busy={pending}>
      <div className="flex items-center gap-2">
        <Link
          href={shift(-1)}
          scroll={false}
          className={buttonClasses("default", "touch:min-w-tap")}
          aria-label={t.previous(t.viewWords[shown.view])}
        >
          <span aria-hidden="true">&lt;</span>
        </Link>
        <h2
          id={headingId}
          data-testid="plan-title"
          aria-live="polite"
          className="min-w-[7ch] text-center text-md font-strong"
        >
          {periodTitle(shown.view, shown.month)}
        </h2>
        <Link
          href={shift(1)}
          scroll={false}
          className={buttonClasses("default", "touch:min-w-tap")}
          aria-label={t.next(t.viewWords[shown.view])}
        >
          <span aria-hidden="true">&gt;</span>
        </Link>
        {here ? null : (
          <Link
            href={planHref({ ...shown, month: thisMonth })}
            scroll={false}
            className={buttonClasses("default")}
          >
            {t.thisPeriod[shown.view]}
          </Link>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 phone:grid phone:w-full phone:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <label className={filterBox}>
          {t.filterApp}:
          <select className={filterSelect} value={chosen.app} onChange={(e) => go({ app: e.target.value })}>
            <option value="">{t.allApps}</option>
            {apps.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {showKind ? (
          <label className={filterBox}>
            {t.filterKind}:
            <select
              className={filterSelect}
              value={chosen.kind}
              onChange={(e) => go({ kind: e.target.value as Shown["kind"] })}
            >
              <option value="">{t.kindFilters.all}</option>
              <option value="blog">{t.kindFilters.blog}</option>
              <option value="social">{t.kindFilters.social}</option>
            </select>
          </label>
        ) : null}
        {topics.length > 0 ? (
          <label className={filterBox}>
            {t.filterTopic}:
            <select
              className={filterSelect}
              value={chosen.topic}
              onChange={(e) => go({ topic: e.target.value })}
            >
              <option value="">{t.allTopics}</option>
              {topics.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {filtered ? (
        <Link
          href={planHref({ ...shown, app: "", topic: "", kind: "" })}
          scroll={false}
          className={toolbarLink}
        >
          {t.clearFilter}
        </Link>
      ) : null}
      <div
        role="group"
        aria-label={t.countsLabel}
        data-testid="plan-counts"
        className="flex flex-wrap items-center gap-1.5"
      >
        <Badge tone="neutral">{t.count(total)}</Badge>
        {stages.map(({ stage, count }) => (
          <Badge key={stage} tone={TONE[stage]}>
            {count} {t.stages[stage].toLowerCase()}
          </Badge>
        ))}
      </div>
      <div role="group" aria-label={t.viewGroup} className="ml-auto flex phone:ml-0 phone:w-full">
        {PLAN_VIEWS.map((view) => (
          <Link
            key={view}
            href={planHref({ ...shown, view })}
            scroll={false}
            aria-current={shown.view === view ? "page" : undefined}
            className={switchPart(shown.view === view)}
          >
            {t.views[view]}
          </Link>
        ))}
      </div>
    </div>
  );
}
