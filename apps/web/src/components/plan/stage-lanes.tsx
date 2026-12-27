"use client";

import type { Lane } from "@studio/core/plan/stage";
import { useId, useState, type ReactNode } from "react";
import { planText as t } from "../../lib/plan-text";
import { ColumnHead, AddIdea } from "./column-parts";
import type { IdeaItem } from "./idea-panel";

/** A lane starts with this many cards, so a long list of published posts does not push the rest out of sight. */
const FIRST = 8;

/** The plan by stage: what waits, what is being written, what has a date and what is out. Each lane ends with its content. */
export function StageLanes({
  lanes,
  card,
  reveal,
  onAdd,
}: {
  lanes: { lane: Lane; ideas: IdeaItem[] }[];
  card: (i: IdeaItem) => ReactNode;
  /** An idea that must be on screen, also when it lies past the first ones. */
  reveal: string | null;
  onAdd: () => void;
}) {
  return (
    <div data-testid="plan-stages" className="grid items-start gap-3 @2xl:grid-cols-2 @4xl:grid-cols-4">
      {lanes.map(({ lane, ideas }) => (
        <StageLane
          key={lane}
          lane={lane}
          ideas={ideas}
          card={card}
          reveal={reveal}
          onAdd={lane === "idea" ? onAdd : null}
        />
      ))}
    </div>
  );
}

function StageLane({
  lane,
  ideas,
  card,
  reveal,
  onAdd,
}: {
  lane: Lane;
  ideas: IdeaItem[];
  card: (i: IdeaItem) => ReactNode;
  reveal: string | null;
  onAdd: (() => void) | null;
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  const whole = all || ideas.findIndex((i) => i.id === reveal) >= FIRST;
  const cards = whole ? ideas : ideas.slice(0, FIRST);
  const hidden = ideas.length - cards.length;
  return (
    <section
      aria-labelledby={id}
      data-lane={lane}
      className="flex min-w-0 flex-col gap-2 rounded-lg bg-neutral-bg p-3"
    >
      <ColumnHead id={id} count={ideas.length}>
        {t.lanes[lane]}
      </ColumnHead>
      {ideas.length > 0 ? (
        <ul className="grid gap-2">{cards.map(card)}</ul>
      ) : (
        <p className="text-sm text-text-2">{t.laneEmpty[lane]}</p>
      )}
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          aria-label={t.showMoreIn(hidden, t.lanes[lane])}
          className="inline-flex min-h-8 w-fit items-center text-sm text-link underline touch:min-h-tap"
        >
          {t.showMore(hidden)}
        </button>
      ) : null}
      {onAdd ? <AddIdea label={t.addTo} onClick={onAdd} /> : null}
    </section>
  );
}
