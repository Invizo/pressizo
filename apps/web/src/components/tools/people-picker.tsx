"use client";

import type { ToolScope } from "@studio/core/tools/scopes";
import { Input } from "@studio/ui";
import { useId, useState } from "react";
import { connectionsText as t, shortList } from "../../lib/connections-text";

/** An active member someone can make a connection for. */
export type Person = {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  isOwner: boolean;
  /** The scopes that do anything for this person's role. */
  scopes: readonly ToolScope[];
  /** The apps they work on; null for all. */
  apps: readonly string[] | null;
};
export type RoleOption = { id: string; name: string };

export const nameOf = (person: { name: string; email: string }): string => person.name || person.email;

/** From this many people on, a list is quicker to search than to read. */
const SEARCH_FROM = 8;

export const toggled = <T,>(list: readonly T[], item: T, on: boolean): T[] =>
  on ? [...list, item] : list.filter((x) => x !== item);

/** Not a grid: its rows would shrink to the minimum height of a row and cut the second line. */
const list = "divide-y divide-border overflow-y-auto rounded-md border border-border";
const row =
  "flex min-h-9 items-start gap-2 px-3 py-2 text-sm hover:bg-hover touch:min-h-tap touch:py-3 has-[:checked]:bg-nav-on";

export function PeoplePicker({
  people,
  chosen,
  onChange,
  me,
}: {
  people: readonly Person[];
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
  me: string;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const wanted = typed.trim().toLowerCase();
  const shown = people.filter((p) => `${p.name} ${p.email} ${p.roleName}`.toLowerCase().includes(wanted));
  const names = people.filter((p) => chosen.includes(p.id)).map(nameOf);
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-1 text-sm">{t.peopleLegend}</legend>
      {people.length >= SEARCH_FROM ? (
        <Input
          type="search"
          aria-label={t.peopleSearch}
          placeholder={t.peopleSearch}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          // Enter would send the form around this field.
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />
      ) : null}
      {shown.length > 0 ? (
        <div className={`${list} max-h-64`}>
          {shown.map((p) => (
            <label key={p.id} htmlFor={`${id}-${p.id}`} className={row}>
              <input
                id={`${id}-${p.id}`}
                type="checkbox"
                className="mt-0.5 size-4 shrink-0"
                checked={chosen.includes(p.id)}
                onChange={(e) => onChange(toggled(chosen, p.id, e.target.checked))}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-medium">{nameOf(p)}</span>
                {p.id === me ? ` (${t.you})` : ""}
                <span className="block text-xs text-text-2">
                  {p.name ? `${p.roleName} · ${p.email}` : p.roleName}
                </span>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="text-text-2">{t.searchEmpty(typed.trim())}</p>
      )}
      {/* The search can hide a chosen person, so the choice is also written out. */}
      <p role="status" className="text-xs text-text-2 [overflow-wrap:anywhere]">
        {t.chosen(names.length)}
        {names.length > 0 ? `: ${shortList(names)}` : ""}
      </p>
    </fieldset>
  );
}

export function RolePicker({
  roles,
  people,
  chosen,
  onChange,
  needsPeople,
}: {
  roles: readonly RoleOption[];
  people: readonly Person[];
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
  /** For making connections: a role that nobody has leads to none, so it cannot be chosen. */
  needsPeople: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-1 text-sm">{t.rolesLegend}</legend>
      <div className={`${list} max-h-80`}>
        {roles.map((role) => {
          const names = people.filter((p) => p.roleId === role.id).map(nameOf);
          return (
            <label
              key={role.id}
              htmlFor={`${id}-${role.id}`}
              className={`${row} has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2 has-[:disabled]:hover:bg-transparent`}
            >
              <input
                id={`${id}-${role.id}`}
                type="checkbox"
                className="mt-0.5 size-4 shrink-0"
                checked={chosen.includes(role.id)}
                disabled={needsPeople && names.length === 0}
                onChange={(e) => onChange(toggled(chosen, role.id, e.target.checked))}
                aria-describedby={`${id}-${role.id}-who`}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-medium">{role.name}</span>
                <span id={`${id}-${role.id}-who`} className="block text-xs text-text-2">
                  {names.length > 0 ? t.inRole(names.length, shortList(names)) : t.nobodyInRole}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
