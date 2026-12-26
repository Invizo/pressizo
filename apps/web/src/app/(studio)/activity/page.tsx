import { actorName, isSignedOut } from "@studio/core/activity/actor";
import { describeAction, describeEntry, describeVia } from "@studio/core/activity/labels";
import {
  activityFilterOptions,
  activityQuery,
  EXPORT_LIMIT,
  type ActivityFilter,
  type ActivityPlace,
  parseActivityParams,
  queryActivity,
} from "@studio/core/activity/query";
import { todayIn } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { buttonClass, DeniedState, EmptyState, messages } from "@studio/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { ActivityToolbar } from "../../../components/activity/activity-toolbar";
import { PageHeader } from "../../../components/page-header";
import { activityText } from "../../../lib/activity-text";
import { guardPage } from "../../../lib/guard";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Activity" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function ActivityPage({ searchParams }: Props) {
  const guard = await guardPage(["workspace.activity"], "/activity");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={activityText.title} />
        <DeniedState what="the Activity page" permission={guard.missing} />
      </>
    );
  }
  const raw = await searchParams;
  const { filter, place } = parseActivityParams({ get: (name) => first(raw[name]) ?? null });
  const zone = await timeZone();
  const stamp = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: zone,
  });
  const [result, options] = await Promise.all([
    queryActivity(db(), guard.session, filter, place, zone),
    activityFilterOptions(db(), guard.session),
  ]);
  const filtered = Object.keys(filter).length > 0;
  const href = (f: ActivityFilter, p: ActivityPlace = null) => {
    const q = activityQuery(f, p);
    return q ? `/activity?${q}` : "/activity";
  };
  /** A name in an entry narrows the list to it, and keeps the other filters. */
  const narrow = (patch: ActivityFilter, text: string, label: string) => (
    <Link
      href={href({ ...filter, ...patch })}
      prefetch={false}
      className="underline underline-offset-4"
      title={label}
    >
      {text}
    </Link>
  );

  const exportHref = `/api/activity/export${activityQuery(filter) ? `?${activityQuery(filter)}` : ""}`;

  return (
    <>
      <PageHeader title={activityText.title}>
        {result.total > 0 ? (
          <a className={buttonClass("default")} href={exportHref} download>
            {activityText.export}
          </a>
        ) : null}
      </PageHeader>
      <p className="mb-4 max-w-[62ch] text-text-2">{activityText.intro}</p>

      <ActivityToolbar
        filter={filter}
        today={todayIn(zone)}
        members={options.members.map((m) => ({ value: m.id, label: m.label }))}
        actions={options.actions
          .map((a) => ({ value: a, label: describeAction(a) }))
          .sort((a, b) => a.label.localeCompare(b.label))}
        apps={options.apps.map((a) => ({ value: a.slug, label: a.name }))}
      />

      {result.total === 0 ? (
        filtered ? (
          <EmptyState
            title={activityText.count(0, 0, false)}
            description={messages.states.emptyFiltered}
            action={
              <a className={buttonClass("default")} href="/activity">
                {activityText.clear}
              </a>
            }
          />
        ) : (
          <EmptyState title={activityText.emptyTitle} description={activityText.emptyBody} />
        )
      ) : (
        <section aria-labelledby="entries-heading" className="grid gap-2">
          <h2 id="entries-heading" className="text-sm text-text-2" aria-live="polite">
            {activityText.count(result.rows.length, result.total, result.capped)}
            {result.capped ? `. ${activityText.exportCapped(EXPORT_LIMIT)}` : ""}
          </h2>
          <ol className="m-0 grid list-none gap-2 p-0" data-testid="activity-entries">
            {result.rows.map((row) => {
              const typed = isSignedOut(row) && row.actorEmail !== row.targetLabel ? row.actorEmail : null;
              const { words, target } = describeEntry(row);
              return (
                <li key={row.id} className="rounded-lg bg-surface p-4 shadow-card">
                  <p className="[overflow-wrap:anywhere]">
                    <span className="font-strong">
                      {row.memberId
                        ? narrow({ memberId: row.memberId }, actorName(row), activityText.onlyThisMember)
                        : actorName(row)}
                    </span>{" "}
                    {words}
                    {target ? (
                      <>
                        {" "}
                        <span className="font-medium">{target}</span>
                      </>
                    ) : null}
                  </p>
                  <p className="pt-1 text-xs text-text-2">
                    <time dateTime={row.at.toISOString()}>{stamp.format(row.at)}</time>
                    {row.appSlug ? (
                      <>
                        {" · "}
                        {narrow(
                          { app: row.appSlug },
                          `App ${row.appName ?? row.appSlug}`,
                          activityText.onlyThisApp,
                        )}
                      </>
                    ) : null}
                    {typed ? ` · ${activityText.typedAddress(typed)}` : ""}
                    {row.ip ? ` · IP ${row.ip}` : ""}
                    {describeVia(row.details) ? ` · ${describeVia(row.details)}` : ""}
                  </p>
                </li>
              );
            })}
          </ol>
          <nav aria-label="Pages of the activity log" className="flex flex-wrap items-center gap-2 pt-2">
            {place ? (
              <Link className={buttonClass("default")} href={href(filter)}>
                {activityText.newest}
              </Link>
            ) : null}
            {result.newer !== null ? (
              <Link
                className={buttonClass("default")}
                href={href(filter, { after: result.newer })}
                rel="prev"
              >
                {activityText.previous}
              </Link>
            ) : null}
            {result.older !== null ? (
              <Link
                className={buttonClass("default")}
                href={href(filter, { before: result.older })}
                rel="next"
              >
                {activityText.next}
              </Link>
            ) : null}
          </nav>
        </section>
      )}
    </>
  );
}
