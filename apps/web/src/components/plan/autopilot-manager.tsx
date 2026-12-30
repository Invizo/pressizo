"use client";

import { AI_PROVIDERS, type AiProviderId } from "@studio/core/ai/catalogue";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { Badge, Button, Field, selectClass } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { autopilotText as t, planText } from "../../lib/plan-text";

type RuleValues = {
  allIdeas: boolean;
  accountIds: string[];
  skillId: string | null;
  provider: string;
  leadDays: number;
  direct: boolean;
};
type Place = {
  /** Null: the ideas without an app. */
  slug: string | null;
  name: string;
  mayChange: boolean;
  mayDirect: boolean;
  rule: (RuleValues & { enabled: boolean; mine: boolean; memberName: string | null }) | null;
};
type Account = {
  id: string;
  network: NetworkId;
  name: string;
  handle: string | null;
  connected: boolean;
  needsMedia: boolean;
  apps: string[];
};
type Shared = {
  providers: AiProviderId[];
  /** The providers are those of the team. */
  team: boolean;
  leadDays: { min: number; max: number; standard: number };
  accounts: Account[];
  skills: { id: string; name: string; appSlug: string | null }[];
};
type Notice = { tone: "ok" | "error"; text: string } | null;

const providerName = (id: string) => (id in AI_PROVIDERS ? AI_PROVIDERS[id as AiProviderId].name : id);
const accountName = (a: Account) => `${a.name} (${NETWORK_NAMES[a.network]})`;

/** Switches Autopilot on and off for each app, and holds how it works there. */
export function AutopilotManager({
  csrfToken,
  mayUseAi,
  mayConnect,
  places,
  ...shared
}: Shared & { csrfToken: string; mayUseAi: boolean; mayConnect: boolean; places: Place[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const list = useRef<HTMLUListElement>(null);
  const closed = useRef<string | null>(null);

  // The button that opened the form is gone while it is open, so the focus goes back once it is there again.
  useEffect(() => {
    if (open !== null || closed.current === null) return;
    const row = [...(list.current?.children ?? [])].find(
      (li) => (li as HTMLElement).dataset.place === closed.current,
    );
    closed.current = null;
    row?.querySelector("button")?.focus();
  }, [open]);
  const close = () => {
    closed.current = open;
    setOpen(null);
  };

  async function call(method: "PUT" | "DELETE", body: unknown, done: string, refused?: (r: string) => void) {
    const refuse = refused ?? ((text: string) => setNotice({ tone: "error", text }));
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot", {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        refuse(data.message ?? planText.failed);
        return false;
      }
      setNotice({ tone: "ok", text: done });
      router.refresh();
      return true;
    } catch {
      refuse(planText.noNetwork);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const ready = mayUseAi && shared.providers.length > 0;
  return (
    <div data-wide className="@container grid gap-4">
      <p
        role={notice?.tone === "error" ? "alert" : "status"}
        aria-live="polite"
        data-testid="autopilot-notice"
        className={
          notice
            ? `sticky top-16 z-20 rounded-md px-3 py-2 text-sm font-medium shadow-pop ${notice.tone === "error" ? "bg-crit-bg text-crit" : "bg-ok-bg text-ok"}`
            : "sr-only"
        }
      >
        {notice?.text ?? ""}
      </p>
      {ready ? null : (
        <p className="rounded-md bg-warn-bg px-3 py-2 text-sm text-text">
          {!mayUseAi ? (
            t.aiForbidden
          ) : mayConnect ? (
            <>
              {t.keyNeeded}{" "}
              <a href="/settings#ai" className="text-link underline">
                {t.openSettings}
              </a>
            </>
          ) : (
            t.keyAsk
          )}
        </p>
      )}
      <ul ref={list} className="divide-y divide-border rounded-lg bg-surface px-4 py-1 shadow-card">
        {places.map((place) => {
          const key = place.slug ?? "";
          const on = place.rule?.enabled ?? false;
          return (
            <li key={key} data-place={key} className="grid gap-3 py-4" data-testid="autopilot-place">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="grid min-w-0 gap-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-sm font-strong [overflow-wrap:anywhere]">
                    {place.name}
                    <Badge tone={on ? "ok" : "neutral"}>{on ? t.on : t.off}</Badge>
                  </h2>
                  {place.rule && on ? <Summary rule={place.rule} {...shared} /> : null}
                </div>
                {open === key ? null : (
                  <div className="flex flex-wrap gap-2">
                    {ready && place.mayChange ? (
                      <Button
                        disabled={busy}
                        aria-label={`${on ? t.change : t.setUp}: ${place.name}`}
                        onClick={() => {
                          setNotice(null);
                          setOpen(key);
                        }}
                      >
                        {on ? t.change : t.setUp}
                      </Button>
                    ) : null}
                    {on ? (
                      <Button
                        variant="plain"
                        disabled={busy}
                        aria-label={`${t.switchOff}: ${place.name}`}
                        onClick={() => call("DELETE", { appSlug: place.slug }, t.switchedOff(place.name))}
                      >
                        {t.switchOff}
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
              {open === key ? (
                <RuleForm
                  place={place}
                  busy={busy}
                  {...shared}
                  onCancel={close}
                  onSave={async (values, refused) => {
                    const body = { appSlug: place.slug, ...values };
                    if (await call("PUT", body, t.saved(place.name), refused)) close();
                  }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Summary({ rule, accounts, skills }: Shared & { rule: NonNullable<Place["rule"]> }) {
  const names = accounts.filter((a) => rule.accountIds.includes(a.id)).map(accountName);
  const others = rule.accountIds.length - names.length;
  const skill = skills.find((s) => s.id === rule.skillId);
  return (
    <p className="max-w-[75ch] text-sm text-text-2 [overflow-wrap:anywhere]">
      {[
        t.postsTo([...names, ...(others > 0 ? [t.others(others)] : [])].join(", ")),
        `${rule.allIdeas ? t.everyIdea : t.chosenIdeas}, ${t.before(rule.leadDays)}.`,
        rule.direct ? t.sumDirect : t.sumWaits,
        skill ? t.sumSkill(skill.name) : "",
        t.sumKey(rule.mine ? null : (rule.memberName ?? t.formerMember), providerName(rule.provider)),
      ]
        .filter(Boolean)
        .join(" ")}
    </p>
  );
}

function RuleForm({
  place,
  busy,
  providers,
  team,
  leadDays,
  accounts,
  skills,
  onSave,
  onCancel,
}: Shared & {
  place: Place;
  busy: boolean;
  onSave: (values: RuleValues, refused: (reason: string) => void) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const { rule, slug } = place;
  const fits = skills.filter((s) => s.appSlug === null || s.appSlug === slug);
  const [values, setValues] = useState<RuleValues>(() => ({
    allIdeas: rule?.allIdeas ?? true,
    accountIds: (rule?.accountIds ?? []).filter((id) => accounts.some((a) => a.id === id)),
    skillId: fits.some((s) => s.id === rule?.skillId) ? (rule?.skillId ?? null) : null,
    provider: providers.find((p) => p === rule?.provider) ?? providers[0] ?? "",
    leadDays: rule?.leadDays ?? leadDays.standard,
    direct: place.mayDirect && (rule?.direct ?? false),
  }));
  const [refusal, setRefusal] = useState("");
  const start = useRef<HTMLFormElement>(null);
  useEffect(() => start.current?.focus(), []);
  const set = (patch: Partial<RuleValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setRefusal("");
  };
  const mine = (a: Account) => slug !== null && a.apps.includes(slug);
  // Accounts that can be chosen come first, and among them those of the app.
  const rank = (a: Account) => Number(!a.needsMedia) * 2 + Number(mine(a));
  const sorted = [...accounts].sort((a, b) => rank(b) - rank(a));

  return (
    <form
      ref={start}
      tabIndex={-1}
      aria-label={t.formFor(place.name)}
      className="grid gap-5 border-t border-border pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (values.accountIds.length === 0) return setRefusal(t.accountsNeeded);
        onSave(values, setRefusal);
      }}
    >
      <div className="grid items-start gap-5 @3xl:grid-cols-2">
        <Group legend={t.accountsLabel}>
          {sorted.length === 0 ? <p className="text-sm text-text-2">{t.noAccounts}</p> : null}
          {sorted.map((a) => (
            <Choice
              key={a.id}
              type="checkbox"
              id={`${uid}-acc-${a.id}`}
              checked={values.accountIds.includes(a.id)}
              // A chosen account that lost its connection can still be taken out.
              disabled={a.needsMedia || (!a.connected && !values.accountIds.includes(a.id))}
              onChange={(on) =>
                set({
                  accountIds: on
                    ? [...values.accountIds, a.id]
                    : values.accountIds.filter((id) => id !== a.id),
                })
              }
              label={a.name}
              help={[
                `${NETWORK_NAMES[a.network]}${a.handle ? ` ${a.handle}` : ""}`,
                a.needsMedia ? t.needsMedia : a.connected ? "" : t.reconnect,
              ]
                .filter(Boolean)
                .join(". ")}
            />
          ))}
        </Group>
        <div className="grid gap-5">
          <Group legend={t.ideasLabel}>
            <Choice
              type="radio"
              id={`${uid}-all`}
              name={`${uid}-ideas`}
              checked={values.allIdeas}
              onChange={() => set({ allIdeas: true })}
              label={t.everyIdea}
              help={t.everyIdeaHelp}
            />
            <Choice
              type="radio"
              id={`${uid}-some`}
              name={`${uid}-ideas`}
              checked={!values.allIdeas}
              onChange={() => set({ allIdeas: false })}
              label={t.chosenIdeas}
              help={t.chosenIdeasHelp}
            />
          </Group>
          <Group legend={t.thenLabel}>
            <Choice
              type="radio"
              id={`${uid}-wait`}
              name={`${uid}-then`}
              checked={!values.direct}
              onChange={() => set({ direct: false })}
              label={t.waits}
              help={t.waitsHelp}
            />
            <Choice
              type="radio"
              id={`${uid}-direct`}
              name={`${uid}-then`}
              checked={values.direct}
              disabled={!place.mayDirect}
              onChange={() => set({ direct: true })}
              label={t.direct}
              help={place.mayDirect ? t.directHelp : t.directForbidden}
            />
          </Group>
        </div>
      </div>
      <div className="grid items-start gap-4 @3xl:grid-cols-3">
        <Field id={`${uid}-lead`} label={t.leadLabel} help={t.leadHelp}>
          <select
            className={selectClass}
            value={values.leadDays}
            onChange={(e) => set({ leadDays: Number(e.target.value) })}
          >
            {Array.from({ length: leadDays.max - leadDays.min + 1 }, (_, n) => n + leadDays.min).map((n) => (
              <option key={n} value={n}>
                {t.before(n)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${uid}-skill`} label={t.skillLabel} help={t.skillHelp}>
          <select
            className={selectClass}
            value={values.skillId ?? ""}
            onChange={(e) => set({ skillId: e.target.value || null })}
          >
            <option value="">{t.noSkill}</option>
            {fits.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${uid}-key`} label={t.keyLabel} help={t.keyHelp(place.slug ? place.name : null, team)}>
          <select
            className={selectClass}
            value={values.provider}
            onChange={(e) => set({ provider: e.target.value })}
          >
            {providers.map((p) => (
              <option key={p} value={p}>
                {t.yourKey(providerName(p), team)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {refusal ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit">
          {refusal}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? t.saving : rule?.enabled ? t.save : t.switchOn}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

const Group = ({ legend, children }: { legend: string; children: ReactNode }) => (
  <fieldset className="min-w-0">
    <legend className="mb-1 text-sm font-medium">{legend}</legend>
    <div className="-mx-2 grid gap-0.5">{children}</div>
  </fieldset>
);

function Choice({
  id,
  type,
  name,
  checked,
  disabled = false,
  onChange,
  label,
  help,
}: {
  id: string;
  type: "checkbox" | "radio";
  name?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  label: string;
  help: string;
}) {
  return (
    <label
      htmlFor={id}
      className="flex min-h-11 items-start gap-2 rounded-md px-2 py-2 hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2"
    >
      <input
        id={id}
        type={type}
        name={name}
        className="mt-0.5 size-4 shrink-0"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-text-2">{help}</span>
      </span>
    </label>
  );
}
