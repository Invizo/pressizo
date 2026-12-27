import type { BadgeTone } from "@studio/ui";
import { Badge, ChevronDownIcon } from "@studio/ui";
import type { Attention, AttentionItem, AttentionKind } from "@studio/networks/analytics/attention";
import { formatInZone } from "@studio/core/blog/time";
import { homeText as t } from "../../lib/home-text";

const TONE: Record<AttentionKind, BadgeTone> = {
  approval: "warn",
  failed: "crit",
  backup: "crit",
  website_busy: "warn",
  website_ends: "warn",
  website_paused: "warn",
  reconnect: "crit",
  queue_paused: "warn",
  sent_back: "info",
  due: "neutral",
};
/** One row on a wide page. The rest is one click away and counted by kind, so a failure is never hidden unnamed. */
const IN_VIEW = 3;
/** Split by lines, not boxed: these already sit in a card. */
const grid = "-mx-3 grid @3xl:-mx-4 @3xl:grid-cols-3 @3xl:gap-y-2";

/** What the member can act on, most urgent first. Server-rendered: every item is a plain link. */
export function AttentionList({ attention, zone }: { attention: Attention; zone: string }) {
  const { items, next } = attention;
  const more = items.slice(IN_VIEW);
  return (
    <section aria-labelledby="attention-h" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
      <div>
        <h2 id="attention-h" className="text-md font-strong">
          {t.attentionHeading}
        </h2>
        {items.length > 0 ? <p className="text-text-2">{t.attentionHelp}</p> : null}
      </div>
      {items.length > 0 ? (
        <div data-testid="attention-list" className="grid gap-2">
          <Items items={items.slice(0, IN_VIEW)} />
          {more.length > 0 ? (
            <details className="group">
              <summary className="-mx-2 inline-flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 font-medium hover:bg-hover active:bg-pressed touch:min-h-tap [&::-webkit-details-marker]:hidden">
                {t.attentionMore(more.length, countKinds(more))}
                <ChevronDownIcon
                  size={18}
                  className="flex-none text-text-2 transition-transform duration-(--motion-fast) group-open:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <div className="pt-2">
                <Items items={more} />
              </div>
            </details>
          ) : null}
        </div>
      ) : (
        <div data-testid="attention-empty" className="grid gap-x-8 gap-y-3 @3xl:grid-cols-2">
          <div>
            <p className="font-medium">{t.nothingTitle}</p>
            <p className="max-w-[60ch] text-text-2">{t.nothingBody}</p>
          </div>
          <div>
            <h3 className="font-medium">{t.nextHeading}</h3>
            {next.length === 0 ? (
              <p className="text-text-2">{t.nextNone}</p>
            ) : (
              <ul>
                {next.map((n) => (
                  <li
                    key={`${n.kind}-${n.id}`}
                    className="flex items-baseline gap-3 touch:flex-wrap touch:gap-x-3"
                  >
                    <a
                      href={n.href}
                      className="flex-1 text-link underline [overflow-wrap:anywhere] touch:inline-flex touch:min-h-tap touch:basis-48 touch:items-center"
                    >
                      {n.title}
                    </a>
                    <span className="tabular-nums text-text-2">{formatInZone(n.at, zone)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const countKinds = (items: AttentionItem[]): string =>
  (Object.keys(TONE) as AttentionKind[])
    .map((kind) => ({ kind, count: items.filter((i) => i.kind === kind).length }))
    .filter((k) => k.count > 0)
    .map((k) => t.kindCount[k.kind](k.count))
    .join(", ");

function Items({ items }: { items: AttentionItem[] }) {
  return (
    <ul className={grid}>
      {items.map((i) => (
        <li
          key={`${i.kind}-${i.id}`}
          className="border-border @max-3xl:not-first:border-t @3xl:not-nth-[3n+1]:border-l @3xl:px-1"
        >
          <a
            href={i.href}
            className="flex h-full min-h-11 flex-col items-start gap-2 rounded-md p-3 text-text no-underline hover:bg-hover active:bg-pressed"
          >
            <Badge tone={TONE[i.kind]}>{t.kindLabel[i.kind]}</Badge>
            <span className="[overflow-wrap:anywhere]">
              <span className="block font-medium">{i.title}</span>
              <span className="block text-text-2">{i.detail}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
