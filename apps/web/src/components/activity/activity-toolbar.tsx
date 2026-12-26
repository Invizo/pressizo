"use client";

import { activityQuery, searchable, type ActivityFilter } from "@studio/core/activity/filter";
import { PERIODS, periodDays, periodOf, type Period } from "@studio/core/activity/periods";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { activityText as t } from "../../lib/activity-text";
import { filterBox, filterSelect, toolbarLink } from "../toolbar-classes";

/** Long enough that a word typed without a pause searches once. */
const TYPING_PAUSE_MS = 400;

type Choice = { value: string; label: string };

function Filter({
  id,
  label,
  any,
  value,
  choices,
  onChoose,
}: {
  id: string;
  label: string;
  any: string;
  value: string | undefined;
  choices: Choice[];
  onChoose: (value: string | undefined) => void;
}) {
  return (
    <label className={filterBox}>
      {label}:
      <select
        id={id}
        className={filterSelect}
        value={value ?? ""}
        onChange={(e) => onChoose(e.target.value || undefined)}
      >
        <option value="">{any}</option>
        {/* A link may name a value that no entry in reach has. It still shows as chosen. */}
        {value && !choices.some((c) => c.value === value) ? <option value={value}>{value}</option> : null}
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const dayBox = `${filterBox} cursor-text`;
const dayInput =
  "min-w-0 border-0 bg-transparent py-1 text-xs font-medium text-text outline-none touch:min-h-[calc(var(--spacing-tap)-2px)] touch:text-base";

/** Search and filters of the activity log. Each applies as soon as it changes and is kept in the address. */
export function ActivityToolbar({
  filter,
  today,
  members,
  actions,
  apps,
}: {
  filter: ActivityFilter;
  today: string;
  members: Choice[];
  actions: Choice[];
  apps: Choice[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(filter);
  const [custom, setCustom] = useState(false);
  const [words, setWords] = useState(filter.words ?? "");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Another link or the Back button changed the search: the box follows.
  const [shownWords, setShownWords] = useState(filter.words);
  if (filter.words !== shownWords) {
    setShownWords(filter.words);
    if ((filter.words ?? "") !== words.trim()) setWords(filter.words ?? "");
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  /** A new filter starts again at the newest entries. */
  const go = (patch: Partial<ActivityFilter>) => {
    clearTimeout(timer.current);
    start(() => {
      const next = { ...chosen, ...patch };
      choose(next);
      const query = activityQuery(next);
      router.push(query ? `/activity?${query}` : "/activity", { scroll: false });
    });
  };
  const search = (text: string) => {
    const trimmed = text.trim();
    const next = searchable(trimmed) ? trimmed : undefined;
    if (next !== chosen.words) go({ words: next });
  };
  const type = (text: string) => {
    setWords(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => search(text), TYPING_PAUSE_MS);
  };

  const period = custom ? "custom" : periodOf(chosen, today);
  const pickPeriod = (value: string) => {
    setCustom(value === "custom");
    if (value === "custom") return;
    go({ from: undefined, to: undefined, ...(value === "any" ? {} : periodDays(value as Period, today)) });
  };
  // While a year is being typed the browser reports days such as 0002-01-01.
  const pickDay = (end: "from" | "to", value: string) => {
    if (value !== "" && value < "2000") return;
    setCustom(true);
    go({ [end]: value || undefined });
  };
  const tooShort = words.trim() !== "" && !searchable(words.trim());

  return (
    <form
      role="search"
      aria-label={t.filtersLabel}
      aria-busy={pending}
      className="mb-4 grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        search(words);
      }}
    >
      <div className="grid gap-1">
        <label htmlFor="activity-search" className="sr-only">
          {t.search}
        </label>
        <input
          id="activity-search"
          type="search"
          maxLength={80}
          value={words}
          onChange={(e) => type(e.target.value)}
          placeholder={t.searchPlaceholder}
          aria-describedby="activity-search-help"
          className="min-h-9 w-full max-w-md rounded-md border border-input-border bg-surface px-3 text-sm text-text placeholder:text-text-2 touch:min-h-tap touch:text-base"
        />
        <p id="activity-search-help" className="min-h-4 text-xs text-text-2" aria-live="polite">
          {tooShort ? t.searchTooShort : pending ? t.updating : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 phone:grid phone:grid-cols-1">
        <Filter
          id="f-member"
          label={t.member}
          any={t.anyMember}
          value={chosen.memberId}
          choices={members}
          onChoose={(memberId) => go({ memberId })}
        />
        <Filter
          id="f-action"
          label={t.action}
          any={t.anyAction}
          value={chosen.action}
          choices={actions}
          onChoose={(action) => go({ action })}
        />
        <Filter
          id="f-app"
          label={t.app}
          any={t.anyApp}
          value={chosen.app}
          choices={apps}
          onChoose={(app) => go({ app })}
        />
        <label className={filterBox}>
          {t.when}:
          <select
            id="f-when"
            className={filterSelect}
            value={period}
            onChange={(e) => pickPeriod(e.target.value)}
          >
            <option value="any">{t.anyTime}</option>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t.periods[p]}
              </option>
            ))}
            <option value="custom">{t.customDays}</option>
          </select>
        </label>
        {period === "custom" ? (
          <>
            <label className={dayBox}>
              {t.from}:
              <input
                id="f-from"
                type="date"
                className={dayInput}
                value={chosen.from ?? ""}
                onChange={(e) => pickDay("from", e.target.value)}
              />
            </label>
            <label className={dayBox}>
              {t.to}:
              <input
                id="f-to"
                type="date"
                className={dayInput}
                value={chosen.to ?? ""}
                onChange={(e) => pickDay("to", e.target.value)}
              />
            </label>
          </>
        ) : null}
        {Object.keys(filter).length > 0 ? (
          <Link href="/activity" scroll={false} className={toolbarLink} onClick={() => setCustom(false)}>
            {t.clear}
          </Link>
        ) : null}
      </div>
      {period === "custom" ? <p className="text-xs text-text-2">{t.dateHelp}</p> : null}
    </form>
  );
}
