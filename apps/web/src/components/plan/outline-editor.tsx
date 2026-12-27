"use client";

import { OUTLINE_MAX, type OutlinePoint } from "@studio/core/plan/outline";
import { Button, Field, Input, Textarea } from "@studio/ui";
import { useEffect, useId, useRef } from "react";
import { draftText as t } from "../../lib/plan-text";

/** A point with a key of its own, so a heading keeps its fields when the order changes. */
export type EditedPoint = OutlinePoint & { key: string };

export const edited = (points: readonly OutlinePoint[]): EditedPoint[] =>
  points.map(({ heading, note }, i) => ({ heading, note, key: `p${i}` }));

/** An empty point with a key that no other point has. */
function emptyPoint(points: readonly EditedPoint[]): EditedPoint {
  let n = points.length;
  while (points.some((p) => p.key === `p${n}`)) n += 1;
  return { heading: "", note: "", key: `p${n}` };
}

/** The headings of an outline in order, each with its note. The keyboard stays with the heading it changed. */
export function OutlineEditor({
  points,
  onChange,
}: {
  points: EditedPoint[];
  onChange: (points: EditedPoint[]) => void;
}) {
  const uid = useId();
  const next = useRef<string | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const inputOf = (key: string) => `${uid}-${key}`;

  useEffect(() => {
    if (next.current === null) return;
    const input = document.getElementById(next.current);
    (input ?? add.current)?.focus();
    next.current = null;
  }, [points]);

  const change = (key: string, patch: Partial<OutlinePoint>) =>
    onChange(points.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  function moveUp(at: number) {
    const moved = points[at]!;
    onChange([...points.slice(0, at - 1), moved, points[at - 1]!, ...points.slice(at + 1)]);
    // At the top the button is switched off, so the heading takes the keyboard.
    if (at === 1) next.current = inputOf(moved.key);
  }

  function remove(at: number) {
    const rest = points.filter((_, i) => i !== at);
    const neighbour = rest[at] ?? rest.at(-1);
    next.current = neighbour ? inputOf(neighbour.key) : "";
    onChange(rest);
  }

  return (
    <div className="grid gap-3">
      <ol className="grid gap-3" data-testid="outline">
        {points.map((p, i) => (
          <li key={p.key} className="grid gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
            <Field id={inputOf(p.key)} label={t.point(i + 1)}>
              <Input
                className="font-medium"
                maxLength={200}
                value={p.heading}
                onChange={(e) => change(p.key, { heading: e.target.value })}
              />
            </Field>
            <Field id={`${inputOf(p.key)}-note`} label={t.pointNote(i + 1)}>
              <Textarea
                rows={2}
                maxLength={600}
                className="field-sizing-content min-h-14!"
                value={p.note}
                onChange={(e) => change(p.key, { note: e.target.value })}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="plain"
                disabled={i === 0}
                aria-label={t.moveUpPoint(i + 1)}
                onClick={() => moveUp(i)}
              >
                {t.moveUp}
              </Button>
              <Button variant="plain" aria-label={t.removePoint(i + 1)} onClick={() => remove(i)}>
                {t.remove}
              </Button>
            </div>
          </li>
        ))}
      </ol>
      {points.length < OUTLINE_MAX ? (
        <div>
          <Button
            ref={add}
            onClick={() => {
              const point = emptyPoint(points);
              next.current = inputOf(point.key);
              onChange([...points, point]);
            }}
          >
            {t.addPoint}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
