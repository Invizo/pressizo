import type { Period } from "@studio/networks/analytics/numbers";
import { CLOUDFLARE_SETTING_NAMES, type BlogTraffic } from "@studio/networks/analytics/traffic";
import {
  ChevronDownIcon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@studio/ui";
import { homeText as t } from "../../lib/home-text";
import type { Block } from "./analytics-section";
import { Card, EmptyCard } from "./card";
import { ChartCard } from "./chart-card";
import { BarCompare } from "./charts";

/** Blog page views from Cloudflare: not connected, failed, nothing yet, or per app with the most viewed posts. */
export function trafficBlocks(traffic: BlogTraffic, days: Period, when: (d: Date) => string): Block[] {
  if (traffic.state === "not_connected")
    return [
      {
        id: "traffic",
        half: true,
        node: (
          <EmptyCard
            title={t.trafficHeading}
            heading={t.trafficNotConnected}
            body={t.trafficNotConnectedBody}
          >
            <SetupSteps />
          </EmptyCard>
        ),
      },
    ];
  if (traffic.state === "error")
    return [
      {
        id: "traffic",
        half: true,
        node: (
          <Card title={t.trafficHeading}>
            <div role="alert" className="grid gap-1 rounded-md bg-crit-bg p-4 text-crit">
              <p className="font-medium">{t.trafficError}</p>
              <p>{t.trafficErrorBody(traffic.message)}</p>
            </div>
          </Card>
        ),
      },
    ];
  if (traffic.perApp.length === 0)
    return [
      {
        id: "traffic",
        half: true,
        node: <EmptyCard title={t.trafficHeading} heading={t.trafficEmptyTitle} body={t.trafficEmptyBody} />,
      },
    ];
  const updated = when(traffic.updatedAt);
  const blocks: Block[] = [
    {
      id: "traffic",
      half: true,
      node: (
        <ChartCard
          title={t.trafficHeading}
          question={t.trafficQuestion}
          updated={updated}
          chart={
            <BarCompare
              label={t.trafficHeading}
              currentLabel={t.pageViews}
              rows={traffic.perApp.map((a) => ({
                label: `${a.name} (${a.visits} visits)`,
                current: a.pageViews,
              }))}
            />
          }
          table={{
            caption: `${t.trafficHeading}, last ${days} days`,
            head: [t.appCol, t.pageViews, t.visits],
            rows: traffic.perApp.map((a) => [a.name, a.pageViews, a.visits]),
          }}
        />
      ),
    },
  ];
  if (traffic.topPosts.length > 0)
    blocks.push({
      id: "viewed",
      half: true,
      node: (
        <Card title={t.mostViewed} updated={updated}>
          <Table label={t.mostViewed}>
            <caption className="sr-only">{t.mostViewed}</caption>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t.titleCol}</TableHeaderCell>
                <TableHeaderCell>{t.appCol}</TableHeaderCell>
                <TableHeaderCell>{t.pageViews}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {traffic.topPosts.map((p) => (
                <TableRow key={p.path}>
                  <TableCell className="font-medium [overflow-wrap:anywhere]">{p.title}</TableCell>
                  <TableCell>{p.app}</TableCell>
                  <TableCell className="tabular-nums">{p.pageViews}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ),
    });
  return blocks;
}

function SetupSteps() {
  return (
    <details className="group">
      <summary className="-mx-2 inline-flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 font-medium hover:bg-hover active:bg-pressed touch:min-h-tap [&::-webkit-details-marker]:hidden">
        {t.trafficSetup}
        <ChevronDownIcon
          size={18}
          className="flex-none text-text-2 transition-transform duration-(--motion-fast) group-open:rotate-180"
        />
      </summary>
      <div className="grid max-w-[60ch] gap-2 pt-1">
        <p>{t.trafficSetupSettings}</p>
        <ul className="grid list-disc gap-1 pl-5">
          {CLOUDFLARE_SETTING_NAMES.map((name) => (
            <li key={name} className="break-all">
              {name}
            </li>
          ))}
        </ul>
        <p className="break-words">{t.trafficSetupRestart}</p>
      </div>
    </details>
  );
}
