import { csrfTokenFor } from "@studio/core/auth/csrf";
import { CALENDAR_PERMISSIONS } from "@studio/core/calendar/access";
import { addDays, monthGrid, parseDay, rangeOf, shiftAnchor, weekDays } from "@studio/core/calendar/days";
import { calendarHides } from "@studio/core/calendar/extras";
import { listBlogApps } from "@studio/core/blog/list";
import { todayIn } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { rowDays } from "@studio/core/docs/table/days";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { taskLink } from "@studio/core/work/link";
import { taskDays } from "@studio/core/work/list";
import { NETWORK_NAMES, OFFERED_NETWORK_IDS } from "@studio/networks/media-limits";
import { CALENDAR_STATUSES, listCalendar, type CalendarStatus } from "@studio/networks/publishing/calendar";
import { DeniedState, buttonClasses } from "@studio/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { CalendarBoard } from "../../../components/calendar/calendar-board";
import { CalendarToolbar } from "../../../components/calendar/calendar-toolbar";
import { ExtraSwitch } from "../../../components/calendar/extra-switch";
import { PageHeader } from "../../../components/page-header";
import { blogText } from "../../../lib/blog-text";
import { calendarText as t } from "../../../lib/calendar-text";
import { chosenApp } from "../../../lib/chosen-app";
import { guardPage } from "../../../lib/guard";
import { publishDeps } from "../../../lib/publishing";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Calendar" };
export const dynamic = "force-dynamic";

type Search = Promise<{ view?: string; date?: string; app?: string; network?: string; status?: string }>;
/** The statuses in the order the line above the grid counts them. Only the two that need someone have a colour. */
const COUNTED: CalendarStatus[] = ["scheduled", "waiting", "failed", "published"];
const COUNT_CLASS: Record<CalendarStatus, string> = {
  scheduled: "text-text",
  waiting: "text-warn",
  failed: "text-crit",
  published: "text-text-2",
};

const monthTitle = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
const rangeTitle = (a: string, b: string) => {
  const f = (d: string, year: boolean) =>
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      ...(year ? { year: "numeric" } : {}),
      timeZone: "UTC",
    }).format(new Date(`${d}T12:00:00Z`));
  return `${f(a, false)} to ${f(b, true)}`;
};

export default async function CalendarPage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage(CALENDAR_PERMISSIONS, "/calendar");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const perms = effectivePermissions(session);
  const zone = await timeZone();
  const query = await searchParams;
  const today = todayIn(zone);
  const view = query.view === "week" ? "week" : "month";
  const anchor = parseDay(query.date) ?? today;
  const days = view === "week" ? weekDays(anchor) : monthGrid(anchor);
  const appOptions = await listAppOptions(db(), session.member.appScope);
  const filters = {
    app: await chosenApp(query.app, appOptions),
    network: OFFERED_NETWORK_IDS.find((id) => id === query.network) ?? "",
    status: (CALENDAR_STATUSES.find((s) => s === query.status) ?? "") as CalendarStatus | "",
  };
  const filtered = Boolean(filters.app || filters.network || filters.status);
  const { from, to } = rangeOf(days, zone);
  const period = { from: days[0]!, to: days.at(-1)! };
  const [items, tables, work, hides] = await Promise.all([
    listCalendar(await publishDeps(), session, {
      from,
      to,
      zone,
      app: filters.app || null,
      network: filters.network || null,
      status: filters.status || null,
    }),
    // A row has no app, network or status, so a filter leaves it out.
    filtered ? { rows: [], more: 0, tables: 0 } : rowDays(db(), session, period),
    // A task has the app of its project, and nothing of the other two.
    filters.network || filters.status
      ? { tasks: [], more: 0, projects: 0 }
      : taskDays(db(), session, { ...period, app: filters.app || null }),
    calendarHides(db(), session),
  ]);
  const showRows = !hides.includes("rows");
  const showTasks = !hides.includes("tasks");
  const rows = showRows ? tables.rows : [];
  const tasks = showTasks ? work.tasks : [];

  const prev = view === "week" ? shiftAnchor("week", anchor, -1) : shiftAnchor("month", anchor, -1);
  const next = view === "week" ? shiftAnchor("week", anchor, 1) : shiftAnchor("month", anchor, 1);
  const title = view === "week" ? rangeTitle(days[0]!, days[6]!) : monthTitle(anchor);
  const maySocial = perms.some((p) => p.startsWith("social."));
  const blogApps = perms.includes("blog.write") ? await listBlogApps(db(), session.member.appScope) : [];
  const blogApp = blogApps.find((a) => a.slug === filters.app) ?? blogApps[0];
  const month = view === "month" ? anchor.slice(0, 7) : "";
  // The dimmed days of the neighbouring months are shown, but they are not part of the period.
  const inPeriod = items.filter((i) => i.day.startsWith(month));
  const counts = COUNTED.map((status) => ({
    status,
    count: inPeriod.filter((i) => i.status === status).length,
  })).filter((c) => c.count > 0);
  const rowCount = tables.rows.filter((row) => row.day.startsWith(month)).length;
  const csrfToken = csrfTokenFor(session.session.csrfSecret);
  const taskCount = work.tasks.filter((task) => task.day.startsWith(month)).length;
  const empty = inPeriod.length === 0 && !(showRows && rowCount > 0) && !(showTasks && taskCount > 0);
  const canMove = {
    posts: items.some((i) => i.canMove),
    rows: rows.some((row) => !row.locked),
    tasks: tasks.some((task) => !task.done),
  };

  return (
    <>
      <PageHeader title={t.title}>
        {perms.includes("social.draft") ? (
          <Link href="/compose" className={buttonClasses("primary")}>
            {t.writePost}
          </Link>
        ) : null}
      </PageHeader>
      <CalendarToolbar
        shown={{ view, date: anchor, ...filters }}
        title={title}
        dates={{
          previous: prev,
          next,
          today,
          month: view === "week" ? addDays(days[0]!, 3) : anchor,
        }}
        apps={appOptions.map((a) => ({ value: a.slug, label: a.name }))}
        networks={maySocial ? OFFERED_NETWORK_IDS.map((id) => ({ value: id, label: NETWORK_NAMES[id] })) : []}
        statuses={CALENDAR_STATUSES.map((s) => ({ value: s, label: t.statuses[s] }))}
      />

      {/* One line says what the period holds, or that it is empty, so the grid starts at the same height either way. */}
      <div className="mb-2 flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {empty ? (
            <p className="text-text-2" data-testid="calendar-empty">
              <span className="font-medium text-text">{t.emptyTitle}.</span>{" "}
              {filtered ? t.emptyFiltered : t.emptyPlain}
            </p>
          ) : inPeriod.length > 0 ? (
            <div
              role="group"
              aria-label={t.countsLabel}
              data-testid="calendar-counts"
              className="flex flex-wrap items-center gap-x-4 gap-y-1 font-medium tabular-nums"
            >
              {counts.map(({ status, count }) => (
                <span key={status} className={COUNT_CLASS[status]}>
                  {count} {t.statuses[status].toLowerCase()}
                </span>
              ))}
            </div>
          ) : null}
          {tables.tables > 0 ? (
            <ExtraSwitch csrfToken={csrfToken} kind="rows" on={showRows} count={rowCount} />
          ) : null}
          {work.projects > 0 ? (
            <ExtraSwitch csrfToken={csrfToken} kind="tasks" on={showTasks} count={taskCount} />
          ) : null}
        </div>
        <p className="text-xs text-text-2">
          {Object.values(canMove).includes(true) ? (
            <span className="touch:hidden">{t.dragHelp(canMove)} </span>
          ) : null}
          {t.zone(zone)}
        </p>
      </div>
      {showRows && tables.more > 0 ? (
        <p className="mb-2 text-sm text-text-2">{t.rowsMore(tables.more)}</p>
      ) : null}
      {showTasks && work.more > 0 ? (
        <p className="mb-2 text-sm text-text-2">{t.tasksMore(work.more)}</p>
      ) : null}
      {!maySocial ? <p className="mb-2 text-sm text-text-2">{t.noSocialNote}</p> : null}

      <CalendarBoard
        key={`${view}:${anchor}`}
        csrfToken={csrfToken}
        view={view}
        days={days}
        month={month}
        today={today}
        timeZone={zone}
        canSocial={perms.includes("social.draft")}
        blogApp={blogApp?.slug ?? null}
        filtered={filtered}
        items={[
          ...items.map((i) => ({
            kind: i.kind,
            id: i.id,
            title: i.title.length > 140 ? `${i.title.slice(0, 139)}...` : i.title,
            day: i.day,
            time: i.time,
            status: i.status,
            statusLabel: i.statusLabel,
            apps: i.appNames.length > 0 ? blogText.websites(i.appNames, i.otherSites) : "",
            networks: i.networks.map((id) => ({ id, name: NETWORK_NAMES[id] })),
            canMove: i.canMove,
            href: i.href,
          })),
          ...rows.map((row) => ({
            kind: "row" as const,
            id: row.id,
            title: row.title,
            day: row.day,
            table: { id: row.table.id, title: row.table.title || t.tableUntitled },
            column: row.column,
            canMove: !row.locked,
            href: `/docs/${row.id}`,
          })),
          ...tasks.map((task) => ({
            kind: "task" as const,
            id: task.id,
            title: task.name,
            day: task.day,
            project: task.project,
            person: task.person,
            done: task.done,
            late: !task.done && task.day < today,
            canMove: !task.done,
            href: taskLink(task.project.id, task.id),
          })),
        ]}
      />
    </>
  );
}
