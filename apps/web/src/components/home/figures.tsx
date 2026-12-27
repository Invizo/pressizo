import type { PublishingNumbers } from "@studio/networks/analytics/numbers";
import { cn, TrendDownIcon, TrendUpIcon } from "@studio/ui";
import Link from "next/link";
import { homeText as t } from "../../lib/home-text";

type Figure = {
  label: string;
  value: number;
  previous: number;
  /** Whether a rise is good news. Plans thin out the further ahead they lie, so for those it is neither. */
  rise?: "good" | "bad";
  href: string;
  action: string;
};

/**
 * The four counts of the period in one row of equal cards: they are the same kind of number, compared in the same
 * way. Each leads to the items it counts, when there are any and the member may open that page.
 */
export function Figures({ numbers, pages }: { numbers: PublishingNumbers; pages: readonly string[] }) {
  const { current, previous, days, app } = numbers;
  const to = (path: string, status: string) => {
    const query = new URLSearchParams({ status, ...(app ? { app } : {}) });
    return `${path}?${query.toString()}`;
  };
  const figures: Figure[] = [
    {
      label: t.tiles.blogVisible,
      value: current.blogVisible,
      previous: previous.blogVisible,
      rise: "good",
      href: to("/posts", "visible"),
      action: t.tileLinks.blogVisible,
    },
    {
      label: t.tiles.socialPublished,
      value: current.socialPublished,
      previous: previous.socialPublished,
      rise: "good",
      href: to("/calendar", "published"),
      action: t.tileLinks.socialPublished,
    },
    {
      label: t.tiles.failed,
      value: current.failed,
      previous: previous.failed,
      rise: "bad",
      href: to("/calendar", "failed"),
      action: t.tileLinks.failed,
    },
    {
      label: t.scheduledAhead(days),
      value: current.scheduled,
      previous: previous.scheduled,
      href: to("/calendar", "scheduled"),
      action: t.tileLinks.scheduled,
    },
  ];
  return (
    <section aria-labelledby="numbers-h">
      <h2 id="numbers-h" className="sr-only">
        {t.numbersHeading}
      </h2>
      <ul className="grid grid-cols-2 gap-4 phone:gap-3 @4xl:grid-cols-4">
        {figures.map((f) => (
          <li key={f.label} className="flex flex-col gap-1 rounded-lg bg-surface p-4 shadow-card">
            <p className="text-md font-medium">{f.label}</p>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-2">
              <p className="font-display text-[28px] font-strong leading-8" data-testid="tile-value">
                {f.value.toLocaleString("en-GB")}
              </p>
              {f.value > 0 && pages.includes(f.href.split("?")[0]!) ? (
                <Link
                  href={f.href}
                  className="inline-flex min-h-8 items-center text-link underline touch:min-h-tap"
                >
                  {f.action}
                </Link>
              ) : null}
            </div>
            <Change value={f.value} previous={f.previous} rise={f.rise} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Change({ value, previous, rise }: Pick<Figure, "value" | "previous" | "rise">) {
  const diff = value - previous;
  const Icon = diff > 0 ? TrendUpIcon : TrendDownIcon;
  const better = diff > 0 === (rise === "good");
  return (
    <p
      className={cn(
        "flex items-center gap-1",
        diff === 0 || !rise ? "text-text-2" : better ? "font-medium text-ok" : "font-medium text-crit",
      )}
    >
      {diff !== 0 ? <Icon size={16} className="flex-none" /> : null}
      {t.change(diff, previous)}
    </p>
  );
}
