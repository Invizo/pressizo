/**
 * Horizontal bars, one row per label. Each row is a text line first (label and values as words), the bars only
 * add length. Current uses solid fill, the previous period a hatched fill in a different ink, so the two are
 * told apart by pattern and by the words, not by colour alone. Both inks keep 3:1 against the card in both themes.
 */
export type BarRow = { label: string; current: number; previous?: number };

export function BarCompare({
  rows,
  currentLabel,
  previousLabel,
  label,
}: {
  rows: BarRow[];
  currentLabel: string;
  previousLabel?: string;
  label: string;
}) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.current, r.previous ?? 0]));
  const pct = (n: number) => `${Math.max(n === 0 ? 0 : 1.5, (n / max) * 100)}%`;
  return (
    <div role="group" aria-label={label} className="grid gap-4">
      {previousLabel ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label="Legend">
          <li className="flex items-center gap-2">
            <span aria-hidden className="h-3 w-6 rounded-sm bg-link" />
            {currentLabel}
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden className="h-3 w-6 rounded-sm bar-hatch" />
            {previousLabel}
          </li>
        </ul>
      ) : null}
      <ul className="grid gap-3">
        {rows.map((r) => (
          <li key={r.label} className="grid gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{r.label}</span>
              <span className="shrink-0 tabular-nums text-text-2">
                {r.current}
                {r.previous !== undefined ? ` (before: ${r.previous})` : ""}
              </span>
            </div>
            <div aria-hidden className="grid gap-1">
              <div className="h-2.5 rounded-r-sm bg-link" style={{ width: pct(r.current) }} />
              {r.previous !== undefined ? (
                <div className="h-2.5 rounded-r-sm bar-hatch" style={{ width: pct(r.previous) }} />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
