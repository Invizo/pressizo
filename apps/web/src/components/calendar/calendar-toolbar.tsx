"use client";

import { ChevronLeftIcon, ChevronRightIcon, buttonClasses } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { calendarText as t } from "../../lib/calendar-text";
import { AppLink, useAppChoice } from "../shell/app-choice";
import { filterBox, filterSelect, switchPart, switchTrack, toolbarLink } from "../toolbar-classes";

/** What the calendar on screen shows: its period and its filters. */
export type CalendarShown = {
  view: "month" | "week";
  date: string;
  app: string;
  network: string;
  status: string;
};

type Option = { value: string; label: string };

function calendarHref(s: CalendarShown): string {
  const query = new URLSearchParams({ view: s.view, date: s.date });
  if (s.app) query.set("app", s.app);
  if (s.network) query.set("network", s.network);
  if (s.status) query.set("status", s.status);
  return `/calendar?${query.toString()}`;
}

/** The select is as wide as the chosen value, not as its longest option, so three filters fit beside the period. */
const select = `${filterSelect} [field-sizing:content]`;

/** The period, the filters and the view switch of the calendar in one row. Filters apply as soon as they change. */
export function CalendarToolbar({
  shown,
  title,
  dates,
  apps,
  networks,
  statuses,
}: {
  shown: CalendarShown;
  title: string;
  /** The day each link lands on. */
  dates: { previous: string; next: string; today: string; month: string };
  apps: Option[];
  /** Empty when the member sees no social posts: only those have a network. */
  networks: Option[];
  statuses: Option[];
}) {
  const router = useRouter();
  const appChoice = useAppChoice();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(shown);
  const go = (patch: Partial<CalendarShown>) =>
    start(() => {
      const next = { ...chosen, ...patch };
      choose(next);
      if (next.app !== chosen.app) appChoice.choose(next.app, calendarHref(next));
      else router.push(calendarHref(next), { scroll: false });
    });
  const period = shown.view === "week" ? "week" : "month";
  const filters = [
    { key: "app" as const, name: t.app, all: t.allApps, options: apps },
    ...(networks.length
      ? [{ key: "network" as const, name: t.network, all: t.allNetworks, options: networks }]
      : []),
    { key: "status" as const, name: t.status, all: t.allStatuses, options: statuses },
  ];

  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2" aria-busy={pending}>
      <div className="flex items-center gap-1 phone:w-full">
        <Link
          href={calendarHref({ ...shown, date: dates.previous })}
          scroll={false}
          className={buttonClasses("default", "px-1.5! touch:min-w-tap")}
          aria-label={t.previous(period)}
        >
          <ChevronLeftIcon size={16} />
        </Link>
        {/* Wide enough for the longest month, so the arrows stay under the pointer while paging. */}
        <h2
          className="min-w-[10.5rem] text-center text-md font-strong tabular-nums phone:min-w-0 phone:flex-1"
          aria-live="polite"
          data-testid="calendar-title"
        >
          {title}
        </h2>
        <Link
          href={calendarHref({ ...shown, date: dates.next })}
          scroll={false}
          className={buttonClasses("default", "px-1.5! touch:min-w-tap")}
          aria-label={t.next(period)}
        >
          <ChevronRightIcon size={16} />
        </Link>
        <Link
          href={calendarHref({ ...shown, date: dates.today })}
          scroll={false}
          className={buttonClasses("default", "ml-1")}
        >
          {t.today}
        </Link>
      </div>

      <div
        role="group"
        aria-label={t.filtersHeading}
        className="flex flex-wrap items-center gap-2 phone:grid phone:w-full phone:grid-cols-2"
      >
        {filters.map((f) => (
          <label key={f.key} className={`${filterBox} phone:last:odd:col-span-2`}>
            {f.name}:
            <select
              name={f.key}
              className={select}
              value={chosen[f.key]}
              onChange={(e) => go({ [f.key]: e.target.value })}
            >
              <option value="">{f.all}</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {shown.app || shown.network || shown.status ? (
        <AppLink
          app=""
          href={calendarHref({ ...shown, app: "", network: "", status: "" })}
          className={toolbarLink}
        >
          {t.clear}
        </AppLink>
      ) : null}

      <div role="group" aria-label={t.viewGroup} className={`ml-auto phone:ml-0 ${switchTrack}`}>
        <Link
          href={calendarHref({ ...shown, view: "month", date: dates.month })}
          scroll={false}
          aria-current={shown.view === "month" ? "page" : undefined}
          className={switchPart(shown.view === "month")}
        >
          {t.month}
        </Link>
        <Link
          href={calendarHref({ ...shown, view: "week" })}
          scroll={false}
          aria-current={shown.view === "week" ? "page" : undefined}
          className={switchPart(shown.view === "week")}
        >
          {t.week}
        </Link>
      </div>
    </div>
  );
}
