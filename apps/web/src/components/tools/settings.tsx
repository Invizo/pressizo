"use client";

import type { ToolAccess, ToolSettings } from "@studio/core/tools/access";
import { Button, buttonClasses, useToast } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { toolsText as t } from "../../lib/tools-text";
import { send } from "./api";
import { PeoplePicker, RolePicker, type Person, type RoleOption } from "./people-picker";

const CHOICES: readonly { value: ToolAccess; label: string; help: string }[] = [
  { value: "off", label: t.accessOff, help: t.accessOffHelp },
  { value: "owners", label: t.accessOwners, help: t.accessOwnersHelp },
  { value: "chosen", label: t.accessChosen, help: t.accessChosenHelp },
  { value: "everyone", label: t.accessEveryone, help: t.accessEveryoneHelp },
];

/** A whole card to press. The chosen one is marked by its border and ground, on top of the native control. */
const option =
  "flex min-h-tap items-start gap-2 rounded-md border border-border p-3 text-sm font-medium transition-colors duration-(--motion-fast) hover:bg-hover has-[:checked]:border-primary has-[:checked]:bg-nav-on has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2 has-[:disabled]:hover:bg-transparent [&>span>span]:font-normal";

function Limit({
  label,
  help,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={option}>
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={`${id}-help`}
      />
      <span className="min-w-0">
        {label}
        <span id={`${id}-help`} className="block max-w-[60ch] text-xs text-text-2">
          {help}
        </span>
      </span>
    </label>
  );
}

/** What is sent: the IDs count only with "chosen", and their order means nothing. */
const wanted = ({ access, readOnly, publishing, roles = [], members = [] }: ToolSettings): ToolSettings =>
  access === "chosen"
    ? { access, readOnly, publishing, roles: [...roles].sort(), members: [...members].sort() }
    : { access, readOnly, publishing };

/** The Owner's settings for every connected tool. Nothing changes until Save, so an arrow key never opens the Studio. */
export function ToolSettingsForm({
  saved,
  csrfToken,
  people,
  roles,
}: {
  saved: ToolSettings;
  csrfToken: string;
  /** Who can be chosen. An Owner always may, so Owners and their role are left out. */
  people: readonly Person[];
  roles: readonly RoleOption[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(saved);
  /** What the server has. Known from the answer on, before the page with it arrives. */
  const [kept, setKept] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = JSON.stringify(wanted(value)) !== JSON.stringify(wanted(kept));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (value.access === "chosen" && !value.roles?.length && !value.members?.length) {
      setError(t.chosenNobody);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await send<ToolSettings>("PUT", "/api/tools/settings", csrfToken, wanted(value));
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setKept(value);
    toast.show({ title: t.saved, tone: "success" });
    router.refresh();
  }

  return (
    <form
      onSubmit={submit}
      aria-labelledby="tools-settings"
      className="grid gap-4 rounded-lg bg-surface p-4 shadow-card"
      noValidate
    >
      <div className="grid gap-1">
        <h2 id="tools-settings" className="text-md font-strong">
          {t.settingsHeading}
        </h2>
        <p className="max-w-[70ch] text-text-2">{kept.access === "off" ? t.settingsOff : t.settingsTokens}</p>
      </div>
      <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <legend className="sr-only">{t.settingsHeading}</legend>
        {CHOICES.map((c) => (
          <label key={c.value} className={option}>
            <input
              type="radio"
              name="tools-access"
              className="mt-0.5 size-4 shrink-0"
              checked={value.access === c.value}
              onChange={() => setValue({ ...value, access: c.value })}
              aria-labelledby={`access-${c.value}`}
              aria-describedby={`access-${c.value}-help`}
            />
            <span className="min-w-0">
              <span id={`access-${c.value}`} className="block !font-medium">
                {c.label}
              </span>
              <span id={`access-${c.value}-help`} className="block text-xs text-text-2">
                {c.help}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {value.access === "chosen" ? (
        <div className="grid items-start gap-4 md:grid-cols-2">
          <RolePicker
            roles={roles}
            people={people}
            chosen={value.roles ?? []}
            onChange={(chosen) => setValue({ ...value, roles: chosen })}
            needsPeople={false}
          />
          {people.length > 0 ? (
            <PeoplePicker
              people={people}
              chosen={value.members ?? []}
              onChange={(chosen) => setValue({ ...value, members: chosen })}
              me=""
            />
          ) : null}
        </div>
      ) : null}
      {value.access === "off" ? null : (
        <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2">
          <legend className="mb-2 text-sm">{t.limitsLegend}</legend>
          <Limit
            label={t.readOnly}
            help={t.readOnlyHelp}
            checked={value.readOnly}
            onChange={(readOnly) => setValue({ ...value, readOnly })}
          />
          <Limit
            label={t.publishing}
            help={t.publishingHelp}
            checked={value.publishing}
            disabled={value.readOnly}
            onChange={(publishing) => setValue({ ...value, publishing })}
          />
        </fieldset>
      )}
      {error ? (
        <p role="alert" className="text-sm font-medium text-crit">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={busy || !changed}>
          {busy ? t.saving : t.save}
        </Button>
        {changed ? (
          <Button type="button" onClick={() => setValue(kept)} disabled={busy}>
            {t.discard}
          </Button>
        ) : null}
        <p role="status" className="text-xs text-text-2">
          {changed ? t.unsaved : ""}
        </p>
      </div>
      <div className="border-t border-border pt-3">
        <p className="max-w-[80ch] text-xs text-text-2">{t.never}</p>
      </div>
    </form>
  );
}

/** The same facts for members who cannot change them. Nothing is shown while tools are open and may publish. */
export function ToolsState({
  settings,
  mayConnect,
  manages = false,
  forTokens = false,
  mayChange = false,
}: {
  settings: ToolSettings;
  mayConnect: boolean;
  /** Creates connections for others, whatever the setting says about their own. */
  manages?: boolean;
  /** On the page of access tokens, which nobody can make for somebody else. */
  forTokens?: boolean;
  /** An Owner: the way to the setting, which is on another page. */
  mayChange?: boolean;
}) {
  const off = settings.access === "off";
  const note = off
    ? null
    : settings.readOnly
      ? t.readOnlyNote
      : settings.publishing
        ? null
        : t.publishingNote;
  const title = off
    ? forTokens
      ? t.tokensOffTitle
      : t.offTitle
    : forTokens
      ? t.notYouTokenTitle
      : t.notYouTitle;
  const body = off ? t.offBody : forTokens ? t.notYouTokenBody : manages ? t.notYouManager : t.notYouBody;
  return (
    <>
      {mayConnect ? null : (
        <section className="grid justify-items-start gap-1 rounded-lg bg-surface p-4 shadow-card">
          <h2 className="text-md font-strong">{title}</h2>
          <p className="max-w-[70ch] text-text-2">{body}</p>
          {mayChange ? (
            <Link href="/developers/mcp" className={buttonClasses("primary", "mt-2 min-h-9 px-4")}>
              {t.openMcp}
            </Link>
          ) : null}
        </section>
      )}
      {note ? <p className="max-w-[80ch] rounded-md bg-info-bg p-3 text-info">{note}</p> : null}
    </>
  );
}
