"use client";

import { SCOPE_TEXT, TOOL_SCOPES, type ToolScope } from "@studio/core/tools/scopes";
import { Field, Input, Select } from "@studio/ui";
import { useEffect, useId, useRef } from "react";
import { connectionsText as t, shortList } from "../../lib/connections-text";
import { Choice, Choices } from "../forms/choice";
import { nameOf, toggled, type Person } from "./people-picker";
import { Tick, type AppOption } from "./tokens";

export type Limits = {
  name: string;
  scopes: readonly ToolScope[];
  /** false means every app the person works on. */
  limited: boolean;
  apps: readonly string[];
  /** Days from now, "none" for no end date, "keep" for the date there is. */
  days: string;
  /** When changing one's own: what the tools that are signed in get too. */
  signedIn?: readonly ToolScope[];
};
/** A program that signed in with the connection, with what its member allowed it. */
export type SignedIn = { name: string; scopes: readonly ToolScope[] };

/** The programs that do without a scope although they are signed in, by name. */
export const without = (tools: readonly SignedIn[], scope: ToolScope): string[] => [
  ...new Set(tools.filter((tool) => !tool.scopes.includes(scope)).map((tool) => tool.name)),
];
export type LimitProblem = { field: string | undefined; message: string };

export const DAYS = [7, 30, 90, 365] as const;

export const endDate = (days: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone }).format(
    new Date(Date.now() + days * 86_400_000),
  );

/** What is missing before the next step, as the server would say it. */
export function problemOf(limits: Limits): LimitProblem | null {
  if (!limits.name.trim()) return { field: "name", message: t.needName };
  if (limits.scopes.length === 0) return { field: "scopes", message: t.needScope };
  if (limits.limited && limits.apps.length === 0) return { field: "apps", message: t.needApp };
  return null;
}

/** For the form around the controls: the dialog scrolls, so a message can appear where nobody sees it. */
export function useProblemInView(problem: LimitProblem | null) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (problem) form.current?.querySelector('[role="alert"]')?.scrollIntoView?.({ block: "center" });
  }, [problem]);
  return form;
}

/** How the server wants the limits. "keep" leaves the end date out. */
export const bodyOf = ({ name, scopes, limited, apps, days, signedIn = [] }: Limits) => ({
  name: name.trim(),
  scopes,
  apps: limited ? apps : null,
  ...(days === "keep" ? {} : { days: days === "none" ? null : Number(days) }),
  ...(signedIn.length > 0 ? { signedIn } : {}),
});

const card =
  "flex min-h-tap items-start gap-2 rounded-md border border-border p-3 text-sm transition-colors duration-(--motion-fast) hover:bg-hover has-[:checked]:border-primary has-[:checked]:bg-nav-on";

const Problem = ({ problem, field }: { problem: LimitProblem | null; field: string }) =>
  problem?.field === field ? (
    <p role="alert" className="text-xs font-medium text-crit">
      {problem.message}
    </p>
  ) : null;

/** The controls of a connection: its name, what it may do, in which apps and how long. */
export function ConnectionFields({
  value,
  onChange,
  problem,
  people,
  own,
  apps,
  timeZone,
  readOnly,
  publishing,
  keep,
  tools = [],
}: {
  value: Limits;
  onChange: (value: Limits) => void;
  problem: LimitProblem | null;
  /** Who it is for, to say where a choice has no effect. */
  people: readonly Person[];
  /** Only for the reader's own tools. */
  own: boolean;
  /** The apps the reader can choose from. */
  apps: readonly AppOption[];
  timeZone: string;
  readOnly: boolean;
  publishing: boolean;
  /** When changing one: the end date it has, null for none. */
  keep?: string | null;
  /** When changing one's own: the programs that are signed in with it. */
  tools?: readonly SignedIn[];
}) {
  const id = useId();
  const notes = (scope: ToolScope): string[] => {
    const inVain = people.filter((p) => !p.scopes.includes(scope)).map(nameOf);
    return [
      (scope === "write" || scope === "publish") && readOnly ? t.writingOff : "",
      scope === "publish" && !readOnly && !publishing ? t.publishingOff : "",
      inVain.length > 0 ? t.noEffectFor(shortList(inVain, 3)) : "",
    ].filter(Boolean);
  };
  const { signedIn = [] } = value;
  const pick = (list: readonly ToolScope[], scope: ToolScope, on: boolean) =>
    TOOL_SCOPES.filter((s) => (s === scope ? on : list.includes(s)));
  /** Turning something on is meant for the tools in use too. What was on already stays as the member left it. */
  function toggle(scope: ToolScope, on: boolean) {
    const lacking = on && without(tools, scope).length > 0;
    onChange({
      ...value,
      scopes: pick(value.scopes, scope, on),
      signedIn: pick(signedIn, scope, lacking),
    });
  }
  return (
    <div className="grid gap-5">
      <Field
        id={`${id}-name`}
        label={t.nameLabel}
        help={t.nameHelp}
        error={problem?.field === "name" ? problem.message : undefined}
      >
        <Input
          autoComplete="off"
          maxLength={60}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
        />
      </Field>
      <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-1 text-sm">{t.scopesLegend}</legend>
        {TOOL_SCOPES.map((scope) => {
          const on = value.scopes.includes(scope);
          const lacking = on ? without(tools, scope) : [];
          return (
            <div key={scope} className="grid gap-1">
              <label htmlFor={`${id}-${scope}`} className={card}>
                <input
                  id={`${id}-${scope}`}
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={on}
                  onChange={(e) => toggle(scope, e.target.checked)}
                  aria-describedby={`${id}-${scope}-about`}
                />
                <span className="min-w-0">
                  <span className="font-medium">{SCOPE_TEXT[scope].label}</span>
                  <span id={`${id}-${scope}-about`} className="block text-xs text-text-2">
                    {scope === "read" ? t.readHelp : SCOPE_TEXT[scope].description}
                    {on
                      ? notes(scope).map((note) => (
                          <span key={note} className="block pt-1 font-medium text-text">
                            {note}
                          </span>
                        ))
                      : null}
                  </span>
                </span>
              </label>
              {lacking.length > 0 ? (
                <div className="pl-6">
                  <Tick
                    label={t.alsoFor(SCOPE_TEXT[scope].label, shortList(lacking, 3))}
                    checked={signedIn.includes(scope)}
                    onChange={(give) => onChange({ ...value, signedIn: pick(signedIn, scope, give) })}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
        <Problem problem={problem} field="scopes" />
      </fieldset>
      {apps.length > 1 || value.limited ? (
        <Choices legend={t.appsLegend}>
          <Choice
            name={`${id}-apps`}
            label={own ? t.appsAllOwn : t.appsAll}
            checked={!value.limited}
            onChange={() => onChange({ ...value, limited: false })}
          />
          <Choice
            name={`${id}-apps`}
            label={t.appsSome}
            checked={value.limited}
            onChange={() => onChange({ ...value, limited: true })}
          />
          {value.limited ? (
            <div className="grid gap-x-4 pl-6 sm:grid-cols-2">
              {apps.map((app) => (
                <Tick
                  key={app.slug}
                  label={app.name}
                  checked={value.apps.includes(app.slug)}
                  onChange={(on) => onChange({ ...value, apps: toggled(value.apps, app.slug, on) })}
                />
              ))}
            </div>
          ) : null}
          <Problem problem={problem} field="apps" />
        </Choices>
      ) : null}
      <Field
        id={`${id}-days`}
        label={t.daysLabel}
        error={problem?.field === "days" ? problem.message : undefined}
      >
        <Select
          options={[
            ...(keep === undefined ? [] : [{ value: "keep", label: t.daysKeep(keep) }]),
            ...(keep === null ? [] : [{ value: "none", label: t.daysNone }]),
            ...DAYS.map((n) => ({ value: String(n), label: t.days(n, endDate(n, timeZone)) })),
          ]}
          value={value.days}
          onValueChange={(days) => onChange({ ...value, days })}
        />
      </Field>
    </div>
  );
}
