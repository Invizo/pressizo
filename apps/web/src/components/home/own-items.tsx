import type { OwnItem } from "@studio/networks/analytics/own-items";
import { Badge } from "@studio/ui";
import { homeText as t } from "../../lib/home-text";

/** What a member without "view analytics" sees besides the attention list: their own work in progress. */
export function OwnItems({ items }: { items: OwnItem[] }) {
  return (
    <section
      aria-labelledby="own-h"
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
      data-testid="own-items"
    >
      <div>
        <h2 id="own-h" className="text-md font-strong">
          {t.yourItemsHeading}
        </h2>
        <p className="text-sm text-text-2">{t.yourItemsHelp}</p>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-text-2">{t.yourItemsEmpty}</p>
      ) : (
        <ul className="grid gap-2">
          {items.map((i) => (
            <li key={`${i.kind}-${i.id}`}>
              <a
                href={i.href}
                className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border px-3 py-2 hover:bg-hover"
              >
                <Badge>{t.statusLabel[i.status] ?? i.status}</Badge>
                <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{i.title}</span>
                <span className="text-sm text-text-2">{i.kind === "blog" ? "Blog" : "Social"}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
