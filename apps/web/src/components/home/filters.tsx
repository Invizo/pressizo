"use client";

import { CalendarIcon } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition, type MouseEvent } from "react";
import { homeText as t } from "../../lib/home-text";
import { useAppChoice } from "../shell/app-choice";
import { filterBox, filterSelect, switchPart, switchTrack, toolbarLink } from "../toolbar-classes";

const PERIODS = [7, 30, 90] as const;
type Shown = { days: (typeof PERIODS)[number]; app: string };
const USUAL: Shown = { days: 30, app: "" };

const homeHref = ({ days, app }: Shown) => `/?days=${days}${app ? `&app=${encodeURIComponent(app)}` : ""}`;

/**
 * The period and the app of every number below, and which days they are. Both only change the address, so the page
 * stays server-rendered. While the next numbers load the row is busy, and the page dims the ones on screen.
 */
export function HomeFilters({
  shown,
  apps,
  range,
}: {
  shown: Shown;
  apps: { value: string; label: string }[];
  range: string;
}) {
  const router = useRouter();
  const appChoice = useAppChoice();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(shown);
  const go = (next: Shown) =>
    start(() => {
      choose(next);
      if (next.app !== chosen.app) appChoice.choose(next.app, homeHref(next));
      else router.push(homeHref(next), { scroll: false });
    });
  /** The same as `go` for a plain click on a link; a click that opens a new tab keeps doing that. */
  const follow = (next: Shown) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(next);
  };
  const changed = chosen.days !== USUAL.days || chosen.app !== USUAL.app;
  return (
    <div
      role="group"
      aria-label={t.filtersLabel}
      aria-busy={pending}
      data-home-filters
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <nav aria-label={t.period.label} className={switchTrack}>
        {PERIODS.map((days) => (
          <Link
            key={days}
            href={homeHref({ ...chosen, days })}
            onClick={follow({ ...chosen, days })}
            scroll={false}
            aria-current={days === chosen.days ? "true" : undefined}
            className={switchPart(days === chosen.days)}
          >
            {t.period[days]}
          </Link>
        ))}
      </nav>
      <label className={`${filterBox} phone:flex-1`}>
        <span className="touch:mr-1">{t.appFilter}:</span>
        <select
          name="app"
          className={filterSelect}
          value={chosen.app}
          onChange={(e) => go({ ...chosen, app: e.target.value })}
        >
          <option value="">{t.allApps}</option>
          {apps.map((a) => (
            <option key={a.value} value={a.value}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      {changed ? (
        <Link href="/" onClick={follow(USUAL)} scroll={false} className={toolbarLink}>
          {t.clear}
        </Link>
      ) : null}
      <p
        className="ml-auto flex items-center gap-2 text-text-2 phone:ml-0 phone:w-full"
        data-testid="home-range"
      >
        <CalendarIcon size={16} className="flex-none" />
        <span>{range}</span>
      </p>
    </div>
  );
}
