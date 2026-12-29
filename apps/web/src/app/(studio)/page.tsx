import { formatInZone, todayIn } from "@studio/core/blog/time";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { mayWorkOnTasks } from "@studio/core/work/access";
import { myTasks } from "@studio/core/work/list";
import { mayViewAnalytics } from "@studio/networks/analytics/access";
import { attentionList } from "@studio/networks/analytics/attention";
import { engagementFor } from "@studio/networks/analytics/engagement";
import { publishingNumbers, type Period } from "@studio/networks/analytics/numbers";
import { ownItems } from "@studio/networks/analytics/own-items";
import { blogTraffic, cloudflareSettingsFrom } from "@studio/networks/analytics/traffic";
import type { PublishDeps } from "@studio/networks/publishing/types";
import { LoadingState } from "@studio/ui";
import type { Metadata } from "next";
import { Suspense } from "react";
import { HomeAssistant } from "../../components/assistant/home-field";
import { AnalyticsSection } from "../../components/home/analytics-section";
import { AttentionList } from "../../components/home/attention-list";
import { HomeFilters } from "../../components/home/filters";
import { OwnItems } from "../../components/home/own-items";
import { PageHeader } from "../../components/page-header";
import { WorkProvider } from "../../components/work/work-context";
import { YourTasks } from "../../components/work/your-tasks";
import { dayRange } from "../../lib/chart";
import { chosenApp } from "../../lib/chosen-app";
import { guardPage } from "../../lib/guard";
import { homeText as t } from "../../lib/home-text";
import { visibleHrefs } from "../../lib/nav";
import { publishDeps } from "../../lib/publishing";
import { timeZone } from "../../lib/time-zone";
import { workUse } from "../../lib/work-use";

export const metadata: Metadata = { title: t.title };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const DAY_MS = 86_400_000;

export default async function HomePage({ searchParams }: { searchParams: Search }) {
  // Home is open to every signed-in member; the analytics areas check "view analytics" themselves.
  const { session } = await guardPage(undefined, "/");
  const zone = await timeZone();
  const deps = await publishDeps();
  const attention = await attentionList(deps, session, { zone });
  // A member without an open task keeps the Home they know.
  const mine = mayWorkOnTasks(session) ? await myTasks(db(), session, todayIn(zone)) : null;
  const tasks =
    mine && mine.tasks.length > 0 ? (
      <WorkProvider use={await workUse(session)}>
        <YourTasks initial={mine} />
      </WorkProvider>
    ) : null;

  if (!mayViewAnalytics(session))
    return (
      <>
        <PageHeader title={t.title} />
        <div data-wide className="@container grid gap-4">
          <HomeAssistant />
          <AttentionList attention={attention} zone={zone} />
          {tasks}
          <OwnItems items={await ownItems(deps, session)} />
        </div>
      </>
    );

  const now = new Date();
  const query = await searchParams;
  const daysRaw = Number(one(query.days));
  const days: Period = daysRaw === 7 || daysRaw === 90 ? daysRaw : 30;
  const appOptions = await listAppOptions(db(), session.member.appScope);
  const wanted = await chosenApp(one(query.app), appOptions);
  const app = appOptions.find((a) => a.slug === wanted)?.slug ?? null;
  const dayBack = (periods: number) => todayIn(zone, new Date(now.getTime() - periods * days * DAY_MS));
  return (
    <>
      <PageHeader title={t.title} description={t.updated(`${formatInZone(now, zone)} ${zone}`)} />
      <div data-wide className="group/home @container grid gap-4">
        <HomeAssistant />
        <AttentionList attention={attention} zone={zone} />
        {tasks}
        <HomeFilters
          shown={{ days, app: app ?? "" }}
          apps={appOptions.map((a) => ({ value: a.slug, label: a.name }))}
          range={t.range(dayRange(dayBack(1), dayBack(0)), dayRange(dayBack(2), dayBack(1)))}
        />
        <div className="transition-opacity duration-(--motion-fast) group-has-[[data-home-filters][aria-busy=true]]/home:opacity-60 motion-reduce:transition-none">
          <Suspense fallback={<LoadingState what={t.loadingWhat} />}>
            <Analytics deps={deps} session={session} days={days} app={app} now={now} zone={zone} />
          </Suspense>
        </div>
      </div>
    </>
  );
}

async function Analytics({
  deps,
  session,
  zone,
  ...options
}: {
  deps: PublishDeps;
  session: GuardSession;
  days: Period;
  app: string | null;
  now: Date;
  zone: string;
}) {
  const read = () =>
    Promise.all([
      publishingNumbers(deps, session, { ...options, zone }),
      engagementFor(deps, session, { ...options, zone }),
      blogTraffic(deps, session, { ...options, settings: cloudflareSettingsFrom(config()) }),
    ]);
  const result = await read().catch(() => null);
  if (!result)
    return (
      <section role="alert" className="grid gap-1 rounded-lg bg-crit-bg p-4 text-crit">
        <h2 className="text-md font-strong">{t.loadFailedTitle}</h2>
        <p>{t.loadFailedBody}</p>
        <a href="/" className="min-h-11 py-2 text-crit underline">
          {t.reload}
        </a>
      </section>
    );
  const [numbers, engagement, traffic] = result;
  return (
    <AnalyticsSection
      numbers={numbers}
      engagement={engagement}
      traffic={traffic}
      zone={zone}
      pages={visibleHrefs(effectivePermissions(session))}
    />
  );
}
