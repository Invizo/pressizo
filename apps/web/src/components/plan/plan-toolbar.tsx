"use client";

import { periodTitle, PLAN_VIEWS, shiftPeriod } from "@studio/core/plan/periods";
import type { Stage } from "@studio/core/plan/stage";
import { Badge, buttonClasses } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { planText as t } from "../../lib/plan-text";
import { AppLink, useAppChoice } from "../shell/app-choice";
import { filterBox, filterSelect, switchPart, switchTrack, toolbarLink } from "../toolbar-classes";
import { Loading } from "./loading";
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
  const appChoice = useAppChoice();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(shown);
  const go = (patch: Partial<Shown>) =>
    start(() => {
      const next = { ...chosen, ...patch };
      choose(next);
      if (next.app !== chosen.app) appChoice.choose(next.app, planHref(next));
      else router.push(planHref(next), { scroll: false });
    });
  const filtered = !!(shown.app || shown.topic || shown.kind);
  // By stage the plan has no period, so there is nothing to move through.
  const period = shown.view === "stages" ? null : shown.view;
  const here = periodTitle(shown.view, shown.month) === periodTitle(shown.view, thisMonth);
  const shift = (dir: -1 | 1) => planHref({ ...shown, month: shiftPeriod(shown.view, shown.month, dir) });
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
      aria-busy={pending}
      data-loading={pending || undefined}
    >
      <div className="flex items-center gap-2">
        {period ? (
          <Link
            href={shift(-1)}
            scroll={false}
            className={buttonClasses("default", "touch:min-w-tap")}
            aria-label={t.previous(t.viewWords[period])}
          >
            <span aria-hidden="true">&lt;</span>
            <Loading />
          </Link>
        ) : null}
        <h2
          id={headingId}
          data-testid="plan-title"
          aria-live="polite"
          className={`text-md font-strong ${period ? "min-w-[7ch] text-center" : ""}`}
        >
          {period ? periodTitle(period, shown.month) : t.byStage}
        </h2>
        {period ? (
          <Link
            href={shift(1)}
            scroll={false}
            className={buttonClasses("default", "touch:min-w-tap")}
            aria-label={t.next(t.viewWords[period])}
          >
            <span aria-hidden="true">&gt;</span>
            <Loading />
          </Link>
        ) : null}
        {period && !here ? (
          <Link
            href={planHref({ ...shown, month: thisMonth })}
            scroll={false}
            className={buttonClasses("default")}
          >
            {t.thisPeriod[period]}
            <Loading />
          </Link>
        ) : null}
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
        <AppLink app="" href={planHref({ ...shown, app: "", topic: "", kind: "" })} className={toolbarLink}>
          {t.clearFilter}
          <Loading />
        </AppLink>
      ) : null}
      {period ? (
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
      ) : null}
      <div role="group" aria-label={t.viewGroup} className={`ml-auto phone:ml-0 ${switchTrack}`}>
        {PLAN_VIEWS.map((view) => (
          <Link
            key={view}
            href={planHref({ ...shown, view })}
            scroll={false}
            aria-current={shown.view === view ? "page" : undefined}
            className={switchPart(shown.view === view)}
          >
            {t.views[view]}
            <Loading />
          </Link>
        ))}
      </div>
    </div>
  );
}
