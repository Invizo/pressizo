import { formatInZone } from "@studio/core/blog/time";
import type { Engagement } from "@studio/networks/analytics/engagement";
import { notProvidedBy } from "@studio/networks/analytics/metric-names";
import type { PublishingNumbers } from "@studio/networks/analytics/numbers";
import type { DaySeries } from "@studio/networks/analytics/daily";
import type { BlogTraffic } from "@studio/networks/analytics/traffic";
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, cn } from "@studio/ui";
import type { ReactNode } from "react";
import { dayLabel } from "../../lib/chart";
import { homeText as t } from "../../lib/home-text";
import { Card, EmptyCard } from "./card";
import { ChannelMark } from "./channel-mark";
import { ChartCard, type ChartTable } from "./chart-card";
import { BarCompare } from "./charts";
import { Figures } from "./figures";
import { LineChart } from "./line-chart";
import { trafficBlocks } from "./traffic";

type Props = {
  numbers: PublishingNumbers;
  engagement: Engagement;
  traffic: BlogTraffic;
  zone: string;
  /** The pages this member may open. */
  pages: readonly string[];
};

/** A card in the grid: a chart over time takes the whole width, a comparison or a list half of it. */
export type Block = { id: string; half?: boolean; node: ReactNode };

/** The day and then one column per line: the same numbers the chart draws. */
const dayTable = (caption: string, days: string[], series: DaySeries[], missing: string): ChartTable => ({
  caption,
  head: [t.dayCol, ...series.map((s) => s.name)],
  rows: days.map((day, i) => [dayLabel(day, true), ...series.map((s) => s.values[i] ?? missing)]),
});

const drawsLine = (series: DaySeries[]) => series.some((s) => s.values.filter((v) => v !== null).length > 1);

export function AnalyticsSection({ numbers, engagement, traffic, zone, pages }: Props) {
  const when = (d: Date) => t.updated(`${formatInZone(d, zone)} ${zone}`);
  const read = engagement.updatedAt ? when(engagement.updatedAt) : t.updatedNever;
  const blocks = [
    ...publishingBlocks(numbers, when(numbers.updatedAt)),
    followersBlock(engagement, read),
    ...engagementBlocks(engagement, read),
    ...halves(networkBlocks(engagement, read), comparisonBlocks(numbers, when(numbers.updatedAt))),
    ...trafficBlocks(traffic, numbers.days, when),
  ];
  return (
    <div className="grid gap-4" data-testid="analytics">
      {numbers.hasData ? <Figures numbers={numbers} pages={pages} /> : null}
      <div className="grid gap-4 @3xl:grid-cols-2">
        {inPairs(blocks).map((b) => (
          <div key={b.id} className={cn(!b.half && "@3xl:col-span-2")}>
            {b.node}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Engagement and publishing by turns: the two short lists stand side by side, and so do the two long ones. */
const halves = (a: Block[], b: Block[]): Block[] =>
  [0, 1].flatMap((i) => [a[i], b[i]].filter((block) => block !== undefined));

const count = (n: number) => n.toLocaleString("en-GB");

/** A half card without a neighbour takes the whole row, so the grid has no hole. */
export function inPairs(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const [block, next] = [blocks[i]!, blocks[i + 1]];
    if (block.half && next?.half) out.push(block, blocks[++i]!);
    else out.push({ ...block, half: false });
  }
  return out;
}

function publishingBlocks(numbers: PublishingNumbers, updated: string): Block[] {
  const { days, series } = numbers.daily;
  if (!numbers.hasData || series.length === 0) {
    const [heading, body] = numbers.hasData
      ? [t.dailyEmptyTitle, t.dailyEmptyBody]
      : [t.numbersEmptyTitle, t.numbersEmptyBody];
    return [{ id: "daily", node: <EmptyCard title={t.dailyTitle} heading={heading} body={body} /> }];
  }
  return [
    {
      id: "daily",
      node: (
        <ChartCard
          title={t.dailyTitle}
          question={t.dailyQuestion}
          updated={updated}
          chart={<LineChart label={t.dailyTitle} days={days} series={series} missing={t.noValue} />}
          table={dayTable(t.dayByDay(t.dailyTitle), days, series, t.noValue)}
        />
      ),
    },
  ];
}

function followersBlock({ followers, growth, daily }: Engagement, updated: string): Block {
  if (followers.length === 0)
    return {
      id: "followers",
      half: true,
      node: (
        <EmptyCard title={t.followersHeading} heading={t.followersEmptyTitle} body={t.followersEmptyBody} />
      ),
    };
  return {
    id: "followers",
    node: (
      <ChartCard
        title={t.followersHeading}
        question={t.followersQuestion}
        updated={updated}
        chart={
          <div className="grid gap-4">
            {drawsLine(growth) ? (
              <LineChart
                label={t.followersHeading}
                days={daily.days}
                series={growth}
                signed
                missing={t.noValue}
              />
            ) : (
              <p className="text-text-2">{t.followersOneDay}</p>
            )}
            <div className="border-t border-border pt-4">
              <h3 className="font-medium">{t.followersNow}</h3>
              <ul className="mt-2 grid gap-x-8 gap-y-2 @xl:grid-cols-2">
                {followers.map((s) => {
                  const [first, last] = [s.points[0]!, s.points.at(-1)!];
                  return (
                    <li key={s.accountId} className="flex flex-wrap items-baseline gap-x-2">
                      <span className="self-center">
                        <ChannelMark channel={s.network} />
                      </span>
                      <span className="flex-1 basis-32 [overflow-wrap:anywhere]">{s.accountName}</span>
                      <span className="tabular-nums">
                        <span className="font-medium">{count(last.followers)}</span>
                        {s.points.length > 1 ? (
                          <span className="text-text-2">
                            , {t.followersSince(last.followers - first.followers, dayLabel(first.day))}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        }
        table={{
          caption: t.followersHeading,
          head: [t.accountCol, t.dayCol, t.followersCol],
          rows: followers.flatMap((s) =>
            s.points.map((p) => [s.accountName, dayLabel(p.day, true), p.followers]),
          ),
        }}
      />
    ),
  };
}

function engagementBlocks(engagement: Engagement, updated: string): Block[] {
  const { daily, postsWithoutReadings: waiting } = engagement;
  if (engagement.publishedPosts === 0)
    return [
      {
        id: "engagement",
        half: true,
        node: (
          <EmptyCard
            title={t.engagementHeading}
            heading={t.engagementEmptyTitle}
            body={t.engagementEmptyBody}
          />
        ),
      },
    ];
  return [
    {
      id: "engagement",
      node: (
        <ChartCard
          title={t.engagementHeading}
          question={t.engagementQuestion}
          updated={updated}
          chart={
            <div className="grid gap-3">
              <LineChart
                label={t.engagementHeading}
                days={daily.days}
                series={daily.series}
                missing={t.noValue}
              />
              {waiting > 0 ? <p className="text-text-2">{t.engagementPending(waiting)}</p> : null}
            </div>
          }
          table={dayTable(t.dayByDay(t.engagementHeading), daily.days, daily.series, t.noValue)}
        />
      ),
    },
  ];
}

/** The totals of each network, then the posts that did best. */
function networkBlocks(engagement: Engagement, updated: string): Block[] {
  const { topPosts } = engagement;
  if (engagement.publishedPosts === 0) return [];
  const blocks: Block[] = [
    {
      id: "networks",
      half: true,
      node: (
        <Card title={t.engagementByNetwork} question={t.engagementNote} updated={updated}>
          <Table label={t.engagementByNetwork} className="phone:[&_td]:px-2 phone:[&_th]:px-2">
            <caption className="sr-only">{t.engagementByNetwork}</caption>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t.networkCol}</TableHeaderCell>
                <TableHeaderCell>{t.postsCol}</TableHeaderCell>
                <TableHeaderCell>{t.impressionsCol}</TableHeaderCell>
                <TableHeaderCell>{t.engagementCol}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {engagement.byNetwork.map((n) => (
                <TableRow key={n.network}>
                  <TableCell className="font-medium">
                    <span className="flex items-center gap-2">
                      <ChannelMark channel={n.network} />
                      {n.name}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">{n.posts}</TableCell>
                  <TableCell className="tabular-nums">
                    {!n.providesImpressions
                      ? notProvidedBy(n.network)
                      : n.impressions === null
                        ? t.noReadingYet
                        : count(n.impressions)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {n.engagement === null ? t.noReadingYet : count(n.engagement)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ),
    },
  ];
  if (topPosts.length > 0)
    blocks.push({
      id: "top",
      half: true,
      node: (
        <ChartCard
          title={t.topHeading}
          question={t.topQuestion}
          updated={updated}
          chart={
            <ol className="grid gap-4" data-testid="top-posts">
              {topPosts.map((p) => (
                <li key={p.deliveryId} className="grid gap-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="flex-1 basis-48 font-medium [overflow-wrap:anywhere]">
                      {p.textStart}
                    </span>
                    <span className="shrink-0 tabular-nums">{count(p.engagement)} engagement</span>
                  </div>
                  <div
                    aria-hidden
                    className="h-2 rounded-r-sm bg-link"
                    style={{ width: `${Math.max(1.5, (p.engagement / topPosts[0]!.engagement) * 100)}%` }}
                  />
                  <p className="text-text-2">
                    {p.networkName}, {p.accountName}.{" "}
                    {p.impressions === null
                      ? notProvidedBy(p.network) + " for impressions"
                      : `${count(p.impressions)} impressions`}
                    . Reading after {t.readingWindow[p.window]}.{" "}
                    {p.clicks === null ? "" : `Short link clicks: ${count(p.clicks)}. `}
                    {p.rows.map((r) => `${r.label}: ${r.value}`).join(", ")}
                  </p>
                </li>
              ))}
            </ol>
          }
          table={{
            caption: t.topHeading,
            head: [...t.topTableCols],
            rows: topPosts.map((p) => [
              p.textStart,
              p.networkName,
              p.accountName,
              p.engagement,
              p.impressions === null ? notProvidedBy(p.network) : p.impressions,
              p.clicks ?? t.noShortLinks,
              t.readingWindow[p.window],
              p.rows.map((r) => `${r.label} (${r.key}): ${r.value}`).join(", "),
            ]),
          }}
        />
      ),
    });
  return blocks;
}

/** This period against the one before, per channel and per app. */
function comparisonBlocks(numbers: PublishingNumbers, updated: string): Block[] {
  if (!numbers.hasData) return [];
  const { days: d, byNetwork, byApp } = numbers;
  const labels = { currentLabel: t.currentLabel(d), previousLabel: t.previousLabel(d) };
  const blocks: Block[] = [
    {
      id: "channels",
      half: true,
      node: (
        <ChartCard
          title={t.chartTitle}
          question={t.chartQuestion}
          updated={updated}
          chart={
            <BarCompare
              label={t.chartTitle}
              {...labels}
              rows={byNetwork.map((r) => ({
                label: r.name,
                current: r.current.published,
                previous: r.previous.published,
              }))}
            />
          }
          table={{
            caption: `${t.chartTitle}, last ${d} days and the ${d} days before`,
            head: [
              t.channelCol,
              t.currentLabel(d),
              t.previousLabel(d),
              t.tiles.failed,
              t.scheduledCurrent(d),
            ],
            rows: byNetwork.map((r) => [
              r.name,
              r.current.published,
              r.previous.published,
              r.current.failed,
              r.current.scheduled,
            ]),
          }}
        />
      ),
    },
  ];
  if (numbers.app === null && byApp.length > 0)
    blocks.push({
      id: "apps",
      half: true,
      node: (
        <ChartCard
          title={t.byAppHeading}
          question={t.perAppNote}
          updated={updated}
          chart={
            <BarCompare
              label={t.byAppHeading}
              {...labels}
              rows={byApp.map((a) => ({
                label: a.name,
                current: a.current.blogVisible + a.current.socialPublished,
                previous: a.previous.blogVisible + a.previous.socialPublished,
              }))}
            />
          }
          table={{
            caption: `${t.byAppHeading}, published posts`,
            head: [
              t.appCol,
              t.tiles.blogVisible,
              t.tiles.socialPublished,
              t.tiles.failed,
              t.scheduledCurrent(d),
              t.previousLabel(d),
            ],
            rows: byApp.map((a) => [
              a.name,
              a.current.blogVisible,
              a.current.socialPublished,
              a.current.failed,
              a.current.scheduled,
              a.previous.blogVisible + a.previous.socialPublished,
            ]),
          }}
        />
      ),
    });
  return blocks;
}
