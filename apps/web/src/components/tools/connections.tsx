"use client";

import { SCOPE_TEXT, type ToolScope } from "@studio/core/tools/scopes";
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Input,
  useToast,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { connectionsText as t, shortList } from "../../lib/connections-text";
import { send } from "./api";
import { HowToConnect } from "./connect";
import {
  bodyOf,
  ConnectionFields,
  problemOf,
  without,
  useProblemInView,
  type LimitProblem,
  type Limits,
  type SignedIn,
} from "./connection-fields";
import { CreateConnection, ScopeBadges, type CreateConnectionProps } from "./create-connection";
import { EndAccess } from "./end-access";
import type { Person } from "./people-picker";
import type { AppOption } from "./tokens";

/** One connection, with its dates already written in the workspace time zone. */
export type ConnectionRowView = {
  id: string;
  code: string;
  name: string;
  scopes: readonly ToolScope[];
  apps: readonly string[] | null;
  /** The names of those apps, or null for all. */
  appNames: string | null;
  state: "on" | "paused" | "ended";
  /** The end date, or null for none. */
  until: string | null;
  /** The programs that signed in, and when one was last used. */
  used: string;
  /** Whose it is. */
  person: Person;
  madeBy: string | null;
  /** The programs that are signed in, with what each may do. Empty for somebody else's. */
  signedIn: readonly SignedIn[];
  rights: { change: boolean; end: boolean; why: string | null };
};

type Shared = {
  apps: readonly AppOption[];
  /** The name of the app that is chosen, so that an empty list does not speak for the others. */
  only: string | null;
  address: string;
  timeZone: string;
  readOnly: boolean;
  publishing: boolean;
  csrfToken: string;
};

const card = "grid gap-4 rounded-lg bg-surface p-4 shadow-card";
/** From this many rows on, a list is quicker to search than to read. */
const SEARCH_FROM = 8;

/** The reader's own connections, and the button that starts the steps. */
export function OwnConnections({
  rows,
  create,
  asks,
  ...shared
}: Shared & {
  rows: readonly ConnectionRowView[];
  /** Null for someone who may not create their own. */
  create: CreateConnectionProps | null;
  asks: readonly string[];
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section aria-labelledby="own-connections" className={card}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h2 ref={heading} tabIndex={-1} id="own-connections" className="text-md font-strong outline-none">
            {t.ownHeading}
          </h2>
          <p className="max-w-[70ch] text-text-2">
            {rows.length > 0
              ? t.ownIntro
              : `${shared.only ? t.ownEmptyFor(shared.only) : t.ownEmpty} ${create ? t.ownEmptyMay : t.ownEmptyMayNot}`}
          </p>
        </div>
        {create ? <CreateConnection {...create} /> : null}
      </div>
      {rows.length > 0 ? (
        <Rows
          rows={rows}
          label={t.ownHeading}
          own
          asks={asks}
          onEnded={() => heading.current?.focus()}
          {...shared}
        />
      ) : null}
    </section>
  );
}

/** For whoever manages connections: everyone else's, to look at, change, pause and end. */
export function OthersConnections({
  rows,
  create,
  ...shared
}: Shared & {
  rows: readonly ConnectionRowView[];
  /** The steps start here for a manager who may not create their own; for the others, next to their own. */
  create: CreateConnectionProps | null;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [typed, setTyped] = useState("");
  const wanted = typed.trim().toLowerCase();
  const shown = rows.filter(({ person: p, name }) =>
    `${p.name} ${p.email} ${p.roleName} ${name}`.toLowerCase().includes(wanted),
  );
  return (
    <section aria-labelledby="others-connections" className={card}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h2
            ref={heading}
            tabIndex={-1}
            id="others-connections"
            className="text-md font-strong outline-none"
          >
            {t.othersHeading}
          </h2>
          <p className="max-w-[70ch] text-text-2 [overflow-wrap:anywhere]">
            {rows.length > 0 ? t.othersIntro : shared.only ? t.othersEmptyFor(shared.only) : t.othersEmpty}
          </p>
        </div>
        {rows.length >= SEARCH_FROM ? (
          <Input
            type="search"
            aria-label={t.search}
            placeholder={t.search}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="flex-none basis-64 phone:basis-full"
          />
        ) : null}
        {create ? <CreateConnection {...create} /> : null}
      </div>
      {shown.length > 0 ? (
        <Rows
          rows={shown}
          label={t.othersHeading}
          own={false}
          asks={[]}
          onEnded={() => heading.current?.focus()}
          {...shared}
        />
      ) : rows.length > 0 ? (
        <p role="status" className="text-text-2">
          {t.searchEmpty(typed.trim())}
        </p>
      ) : null}
    </section>
  );
}

function Rows({
  rows,
  label,
  own,
  asks,
  onEnded,
  ...shared
}: Shared & {
  rows: readonly ConnectionRowView[];
  label: string;
  own: boolean;
  asks: readonly string[];
  onEnded: () => void;
}) {
  return (
    <ul aria-label={label} className="m-0 grid list-none divide-y divide-border p-0">
      {rows.map((row) => (
        <Row key={row.id} row={row} own={own} asks={asks} onEnded={onEnded} {...shared} />
      ))}
    </ul>
  );
}

function Row({
  row,
  own,
  asks,
  onEnded,
  ...shared
}: Shared & {
  row: ConnectionRowView;
  own: boolean;
  asks: readonly string[];
  /** The row and its button are about to go: keyboard focus needs another place. */
  onEnded: () => void;
}) {
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const { person, rights } = row;
  const member = own ? null : person.name || person.email;
  const path = `/api/tools/connections/${row.id}`;
  const over = row.state === "ended";
  const useless = row.scopes.filter((scope) => !person.scopes.includes(scope));

  async function act(method: "PATCH" | "DELETE", body: unknown, done: string): Promise<boolean> {
    setBusy(true);
    const result = await send(method, path, shared.csrfToken, body);
    setBusy(false);
    toast.show(result.ok ? { title: done, tone: "success" } : { title: result.message, tone: "error" });
    if (result.ok) router.refresh();
    return result.ok;
  }
  const pause = (paused: boolean) =>
    act("PATCH", { paused }, paused ? t.pausedToast(row.name) : t.resumedToast(row.name));
  const end = () => act("DELETE", undefined, t.endedToast(row.name));

  const facts: (string | null)[] = [
    row.appNames ? t.onlyApps(row.appNames) : t.allApps,
    over ? t.endedOn(row.until ?? "") : row.until ? t.until(row.until) : t.noEnd,
    row.used,
    row.madeBy ? t.madeBy(row.madeBy) : null,
  ];
  return (
    <li className="grid gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-72 gap-1">
          {own ? null : (
            <p className="[overflow-wrap:anywhere]">
              <span className="font-medium">{member}</span>
              <span className="text-text-2">, {person.roleName}</span>
            </p>
          )}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={own ? "font-medium [overflow-wrap:anywhere]" : "[overflow-wrap:anywhere]"}>
              {row.name}
            </span>
            {row.state === "paused" ? <Badge tone="warn">{t.paused}</Badge> : null}
            {over ? <Badge tone="warn">{t.ended}</Badge> : null}
            <ScopeBadges scopes={row.scopes} />
          </p>
          <p className="text-xs text-text-2 [overflow-wrap:anywhere]">
            {facts.filter(Boolean).join("\u00a0· ")}
          </p>
          {useless.length > 0 ? (
            <p className="text-xs font-medium [overflow-wrap:anywhere]">
              {t.noEffect(useless.map((s) => SCOPE_TEXT[s].label).join(", "), person.roleName)}
            </p>
          ) : null}
          {rights.why ? <p className="text-xs text-text-2">{rights.why}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {over ? null : (
            <Button
              aria-expanded={shown}
              aria-controls={`${id}-code`}
              aria-label={shown ? t.hideLabel(row.name, member) : t.showLabel(row.name, member)}
              onClick={() => setShown(!shown)}
            >
              {shown ? t.hide : t.show}
            </Button>
          )}
          {rights.change ? (
            <ChangeConnection row={row} own={own} member={member} disabled={busy} {...shared} />
          ) : null}
          {rights.change && !over ? (
            row.state === "paused" ? (
              <Button
                disabled={busy}
                aria-label={t.resumeLabel(row.name, member)}
                onClick={() => void pause(false)}
              >
                {t.resume}
              </Button>
            ) : (
              <Button
                disabled={busy}
                aria-label={t.pauseLabel(row.name, member)}
                onClick={() => void pause(true)}
              >
                {t.pause}
              </Button>
            )
          ) : null}
          {!rights.end ? null : over ? (
            <Button
              disabled={busy}
              aria-label={t.removeLabel(row.name, member)}
              onClick={async () => {
                if (await end()) onEnded();
              }}
            >
              {t.remove}
            </Button>
          ) : (
            <EndAccess
              words={{
                button: t.end,
                label: t.endLabel(row.name, member),
                title: t.endTitle(row.name, member),
                body: t.endBody,
                confirm: t.endConfirm,
                busy: t.ending,
              }}
              disabled={busy}
              onEnd={end}
              onEnded={onEnded}
            />
          )}
        </div>
      </div>
      <div id={`${id}-code`} hidden={!shown} className="rounded-md border border-border p-3">
        {shown ? (
          <div className="grid gap-3">
            <p className="text-text-2 [overflow-wrap:anywhere]">
              {member ? t.codesOther(member) : t.codesOwn}
            </p>
            <HowToConnect address={shared.address} code={row.code} asks={asks} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

const startOf = (row: ConnectionRowView): Limits => ({
  name: row.name,
  scopes: row.scopes,
  limited: row.apps !== null,
  apps: row.apps ?? [],
  days: "keep",
});

/** The same controls as when it was created, filled in with what it has now. */
function ChangeConnection({
  row,
  own,
  member,
  disabled,
  apps,
  timeZone,
  readOnly,
  publishing,
  csrfToken,
}: Shared & { row: ConnectionRowView; own: boolean; member: string | null; disabled: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [limits, setLimits] = useState(() => startOf(row));
  const [problem, setProblem] = useState<LimitProblem | null>(null);
  const form = useProblemInView(problem);
  const [busy, setBusy] = useState(false);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setLimits(startOf(row));
    setProblem(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const missing = problemOf(limits);
    if (missing) {
      setProblem(missing);
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await send("PATCH", `/api/tools/connections/${row.id}`, csrfToken, bodyOf(limits));
    setBusy(false);
    if (!result.ok) {
      setProblem({ field: result.field, message: result.message });
      return;
    }
    setOpen(false);
    const name = limits.name.trim();
    const given = [...new Set((limits.signedIn ?? []).flatMap((scope) => without(row.signedIn, scope)))];
    toast.show({
      title: given.length > 0 ? t.givenToast(name, shortList(given, 3)) : t.changedToast(name),
      tone: "success",
    });
    router.refresh();
  }
  const inPlace = ["name", "scopes", "apps", "days"].includes(problem?.field ?? "");
  // An app the connection has already stays in the list, also when the reader does not work on it.
  const known = new Set(apps.map((a) => a.slug));
  const kept = (row.apps ?? []).filter((slug) => !known.has(slug)).map((slug) => ({ slug, name: slug }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button disabled={disabled} aria-label={t.changeLabel(row.name, member)}>
          {t.change}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t.changeTitle(row.name)}
        size="wide"
        description={member ? t.person(member, row.person.roleName) : undefined}
        footer={
          <>
            <DialogClose asChild>
              <Button>{t.cancel}</Button>
            </DialogClose>
            <Button variant="primary" type="submit" form={formId} disabled={busy}>
              {busy ? t.saving : t.save}
            </Button>
          </>
        }
      >
        <form ref={form} id={formId} onSubmit={submit} className="grid min-w-0 gap-4" noValidate>
          <ConnectionFields
            value={limits}
            onChange={(value) => {
              setLimits(value);
              setProblem(null);
            }}
            problem={problem}
            people={[row.person]}
            own={own}
            apps={[...apps, ...kept]}
            timeZone={timeZone}
            readOnly={readOnly}
            publishing={publishing}
            keep={row.until}
            tools={row.signedIn}
          />
          <p className="max-w-[60ch] text-xs text-text-2">{own ? t.changeMoreOwn : t.changeMore}</p>
          {problem && !inPlace ? (
            <p role="alert" className="text-sm font-medium text-crit">
              {problem.message}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
