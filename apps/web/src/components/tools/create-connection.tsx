"use client";

import { SCOPE_TEXT, type ToolScope } from "@studio/core/tools/scopes";
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { connectionsText as t } from "../../lib/connections-text";
import { send } from "./api";
import { AppsNote, claudeCodeCommand, HowToConnect, reachOf, withCode } from "./connect";
import {
  bodyOf,
  ConnectionFields,
  endDate,
  problemOf,
  useProblemInView,
  type LimitProblem,
  type Limits,
} from "./connection-fields";
import { CopyText } from "./copy-text";
import { nameOf, PeoplePicker, RolePicker, type Person, type RoleOption } from "./people-picker";
import type { AppOption } from "./tokens";

type Step = "who" | "what" | "check" | "codes";
type Who = "me" | "people" | "roles";
type Made = { id: string; code: string; memberId: string };

const MAX_AT_ONCE = 100;
/** What the consent page offers too: everything but publishing, which somebody has to want. */
const START: Limits = {
  name: t.nameStart,
  scopes: ["read", "write"],
  limited: false,
  apps: [],
  days: "none",
};

const option =
  "flex min-h-tap items-start gap-2 rounded-md border border-border p-3 text-sm transition-colors duration-(--motion-fast) hover:bg-hover has-[:checked]:border-primary has-[:checked]:bg-nav-on";

export type CreateConnectionProps = {
  /** The reader, also when they may not make one for themselves. */
  me: Person;
  mayOwn: boolean;
  /** Set for whoever manages connections: the people and roles they can choose. */
  manage: { people: readonly Person[]; roles: readonly RoleOption[]; isOwner: boolean } | null;
  apps: readonly AppOption[];
  /** The Studio's address for tools, without a code. */
  address: string;
  /** Questions to try once the reader's own tool is connected. */
  asks: readonly string[];
  timeZone: string;
  readOnly: boolean;
  publishing: boolean;
  csrfToken: string;
};

/** Where the reader is. Steps that are done lead back; the ones ahead open with Next. */
function Steps({ all, now, onBack }: { all: readonly Step[]; now: Step; onBack: (step: Step) => void }) {
  const at = all.indexOf(now);
  return (
    <ol aria-label={t.stepsLabel} className="m-0 flex list-none gap-1.5 p-0">
      {all.map((step, i) => {
        const bar = cn("block h-1 rounded-sm", i <= at ? "bg-primary" : "bg-pressed");
        const word = cn("text-xs", i === at ? "font-strong text-text" : "text-text-2 phone:sr-only");
        return (
          <li key={step} aria-current={i === at ? "step" : undefined} className="min-w-0 flex-1">
            {i < at && now !== "codes" ? (
              <button
                type="button"
                onClick={() => onBack(step)}
                className="grid w-full content-start gap-1.5 rounded-sm text-left touch:min-h-tap"
              >
                <span className={bar} />
                <span className={cn(word, "underline")}>{t.steps[step]}</span>
              </button>
            ) : (
              <span className="grid content-start gap-1.5">
                <span className={bar} />
                <span className={word}>{t.steps[step]}</span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Creates connections in steps: who for, what they may do, a look at the result, and a code for each person. */
export function CreateConnection(props: CreateConnectionProps) {
  const { me, mayOwn, manage, apps, address, asks, timeZone, readOnly, publishing, csrfToken } = props;
  const router = useRouter();
  const formId = useId();
  const all: readonly Step[] = manage ? ["who", "what", "check", "codes"] : ["what", "check", "codes"];
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>(all[0]!);
  const [who, setWho] = useState<Who>(mayOwn ? "me" : "people");
  const [members, setMembers] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [limits, setLimits] = useState<Limits>(START);
  const [problem, setProblem] = useState<LimitProblem | null>(null);
  const form = useProblemInView(problem);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Made[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // The button that was pressed is gone with its step, so the focus goes to the heading of the next one.
  useEffect(() => {
    if (moved.current) {
      // Each step starts at its top, with the bar of steps in view.
      form.current?.parentElement?.scrollTo?.({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    }
    moved.current = false;
  }, [step, form]);

  const people = manage?.people ?? [me];
  const chosen =
    who === "me"
      ? [me]
      : people.filter((p) => (who === "people" ? members.includes(p.id) : roleIds.includes(p.roleId)));
  const own = chosen.length === 1 && chosen[0]!.id === me.id;

  function go(next: Step) {
    moved.current = true;
    setProblem(null);
    setStep(next);
  }
  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setStep(all[0]!);
    setWho(mayOwn ? "me" : "people");
    setMembers([]);
    setRoleIds([]);
    setLimits(START);
    setProblem(null);
    setMade([]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step === "codes") return;
    if (step === "who") {
      const message =
        chosen.length === 0
          ? who === "roles"
            ? t.needRole
            : t.needPeople
          : chosen.length > MAX_AT_ONCE
            ? t.tooMany(MAX_AT_ONCE)
            : null;
      if (message) setProblem({ field: "members", message });
      else go("what");
      return;
    }
    if (step === "what") {
      const missing = problemOf(limits);
      if (missing) setProblem(missing);
      else go("check");
      return;
    }
    setBusy(true);
    setProblem(null);
    const path = own ? "/api/tools/connections" : "/api/tools/connections/members";
    const body = own ? bodyOf(limits) : { ...bodyOf(limits), members: chosen.map((p) => p.id) };
    const result = await send<{ made: Made[] }>("POST", path, csrfToken, body);
    setBusy(false);
    if (!result.ok) {
      // The step that can put it right opens, with the reason in place and everything still filled in.
      const { field, message } = result;
      if (field === "members" && manage) go("who");
      else if (field && field !== "members") go("what");
      setProblem({ field, message });
      return;
    }
    setMade(result.data.made);
    go("codes");
    router.refresh();
  }

  const back = all[all.indexOf(step) - 1];
  const at = all.indexOf(step) + 1;
  const headings: Record<Step, string> = {
    who: t.whoHeading,
    what: t.whatHeading,
    check: t.checkHeading(chosen.length),
    codes: t.codesHeading(made.length),
  };
  const inPlace = ["name", "scopes", "apps", "days"];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="primary">{t.create}</Button>
      </DialogTrigger>
      <DialogContent
        title={t.create}
        size="wide"
        footer={
          step === "codes" ? (
            <DialogClose asChild>
              <Button variant="primary">{t.done}</Button>
            </DialogClose>
          ) : (
            <>
              {back ? (
                <Button onClick={() => go(back)} disabled={busy}>
                  {t.back}
                </Button>
              ) : (
                <DialogClose asChild>
                  <Button>{t.cancel}</Button>
                </DialogClose>
              )}
              <Button variant="primary" type="submit" form={formId} disabled={busy}>
                {step === "check" ? (busy ? t.creating : t.submit(chosen.length)) : t.next}
              </Button>
            </>
          )
        }
      >
        <Steps all={all} now={step} onBack={go} />
        <form ref={form} id={formId} onSubmit={submit} className="grid min-w-0 gap-4 pt-2" noValidate>
          <h3 ref={heading} tabIndex={-1} className="text-md font-strong outline-none">
            <span className="sr-only">{t.stepOf(at, all.length)}: </span>
            {headings[step]}
          </h3>
          {step === "who" && manage ? (
            <WhoStep
              {...{ me, mayOwn, manage, who, setWho, members, setMembers, roleIds, setRoleIds }}
              onTouched={() => setProblem(null)}
            />
          ) : null}
          {step === "what" ? (
            <ConnectionFields
              value={limits}
              onChange={(value) => {
                setLimits(value);
                setProblem(null);
              }}
              problem={problem}
              people={chosen}
              {...{ own, apps, timeZone, readOnly, publishing }}
            />
          ) : null}
          {step === "check" ? (
            <CheckStep people={chosen} limits={limits} apps={apps} timeZone={timeZone} />
          ) : null}
          {step === "codes" ? (
            <CodesStep made={made} people={people} me={me} address={address} asks={asks} />
          ) : null}
          {problem && !(step === "what" && inPlace.includes(problem.field ?? "")) ? (
            <p role="alert" className="text-sm font-medium text-crit">
              {problem.message}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WhoStep({
  me,
  mayOwn,
  manage,
  who,
  setWho,
  members,
  setMembers,
  roleIds,
  setRoleIds,
  onTouched,
}: {
  me: Person;
  mayOwn: boolean;
  manage: NonNullable<CreateConnectionProps["manage"]>;
  who: Who;
  setWho: (who: Who) => void;
  members: readonly string[];
  setMembers: (ids: string[]) => void;
  roleIds: readonly string[];
  setRoleIds: (ids: string[]) => void;
  onTouched: () => void;
}) {
  const id = useId();
  const choices: { value: Who; label: string; help: string }[] = [
    ...(mayOwn ? [{ value: "me" as const, label: t.whoMe, help: t.whoMeHelp }] : []),
    { value: "people", label: t.whoPeople, help: t.whoPeopleHelp },
    { value: "roles", label: t.whoRoles, help: t.whoRolesHelp },
  ];
  const alone = manage.people.every((p) => p.id === me.id);
  return (
    <>
      <fieldset className="grid min-w-0 gap-2">
        <legend className="sr-only">{t.whoHeading}</legend>
        {choices.map((choice) => (
          <label key={choice.value} htmlFor={`${id}-${choice.value}`} className={option}>
            <input
              id={`${id}-${choice.value}`}
              type="radio"
              name={`${id}-who`}
              className="mt-0.5 size-4 shrink-0"
              checked={who === choice.value}
              onChange={() => {
                setWho(choice.value);
                onTouched();
              }}
              aria-describedby={`${id}-${choice.value}-help`}
            />
            <span className="min-w-0">
              <span className="font-medium">{choice.label}</span>
              <span id={`${id}-${choice.value}-help`} className="block text-xs text-text-2">
                {choice.help}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {who === "me" ? null : alone ? (
        <p className="text-text-2">{t.noOthers}</p>
      ) : who === "people" ? (
        <PeoplePicker
          people={manage.people}
          chosen={members}
          onChange={(ids) => {
            setMembers(ids);
            onTouched();
          }}
          me={me.id}
        />
      ) : (
        <RolePicker
          roles={manage.roles}
          people={manage.people}
          chosen={roleIds}
          onChange={(ids) => {
            setRoleIds(ids);
            onTouched();
          }}
          needsPeople
        />
      )}
      {who !== "me" && !alone && !manage.isOwner ? (
        <p className="text-xs text-text-2">{t.ownersAside}</p>
      ) : null}
    </>
  );
}

/** What each person really gets: the choice, cut to their role and their apps. */
function CheckStep({
  people,
  limits,
  apps,
  timeZone,
}: {
  people: readonly Person[];
  limits: Limits;
  apps: readonly AppOption[];
  timeZone: string;
}) {
  const until = limits.days === "none" ? t.noEnd : t.until(endDate(Number(limits.days), timeZone));
  const appsOf = (person: Person): string => {
    if (!limits.limited && !person.apps) return t.allApps;
    const reach = apps.filter(
      (a) =>
        (!limits.limited || limits.apps.includes(a.slug)) && (!person.apps || person.apps.includes(a.slug)),
    );
    return reach.length > 0 ? reach.map((a) => a.name).join(", ") : t.checkNoApp;
  };
  return (
    <>
      <p className="text-text-2 [overflow-wrap:anywhere]">{t.checkIntro(limits.name.trim(), until)}</p>
      <ul className="m-0 grid list-none divide-y divide-border rounded-md border border-border p-0">
        {people.map((person) => {
          const may = limits.scopes.filter((scope) => person.scopes.includes(scope));
          return (
            <li key={person.id} className="grid gap-1 px-3 py-2.5">
              <p className="[overflow-wrap:anywhere]">
                <span className="font-medium">{nameOf(person)}</span>
                <span className="text-text-2">, {person.roleName}</span>
              </p>
              {may.length > 0 ? (
                <ScopeBadges scopes={may} />
              ) : (
                <p className="text-xs font-medium text-warn">{t.checkNothing}</p>
              )}
              <p className="text-xs text-text-2 [overflow-wrap:anywhere]">{appsOf(person)}</p>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export const ScopeBadges = ({ scopes }: { scopes: readonly ToolScope[] }) => (
  <span className="flex flex-wrap gap-1">
    {scopes.map((scope) => (
      <Badge key={scope} tone={scope === "publish" ? "info" : "neutral"}>
        {SCOPE_TEXT[scope].label}
      </Badge>
    ))}
  </span>
);

function CodesStep({
  made,
  people,
  me,
  address,
  asks,
}: {
  made: readonly Made[];
  people: readonly Person[];
  me: Person;
  address: string;
  asks: readonly string[];
}) {
  const nameFor = (id: string) => {
    const person = [...people, me].find((p) => p.id === id);
    return person ? nameOf(person) : "";
  };
  const [first] = made;
  if (!first) return null;
  if (made.length === 1) {
    const own = first.memberId === me.id;
    return (
      <>
        <p className="text-text-2 [overflow-wrap:anywhere]">
          {own ? t.codesOwn : t.codesOther(nameFor(first.memberId))}
        </p>
        <HowToConnect address={address} code={first.code} asks={own ? asks : []} />
      </>
    );
  }
  const lines = (what: (own: string) => string) =>
    made.map((m) => ({ id: m.id, name: nameFor(m.memberId), text: what(withCode(address, m.code)) }));
  return (
    <>
      <p className="text-text-2">{t.codesMany}</p>
      <Tabs defaultValue="code">
        <TabsList aria-label={t.howTabs} className="px-0 pt-0">
          <TabsTrigger value="code">{t.codeTab}</TabsTrigger>
          <TabsTrigger value="apps">{t.appsTab}</TabsTrigger>
        </TabsList>
        <TabsContent value="code" className="grid gap-3">
          <CodeList lines={lines(claudeCodeCommand)} label={t.commandFor} rows={2} />
        </TabsContent>
        <TabsContent value="apps" className="grid gap-3">
          {reachOf(address) === "public" ? (
            <CodeList lines={lines((own) => own)} label={t.addressFor} rows={1} />
          ) : (
            <AppsNote address={address} />
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}

function CodeList({
  lines,
  label,
  rows,
}: {
  lines: readonly { id: string; name: string; text: string }[];
  label: (name: string) => string;
  rows: number;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copyAll() {
    try {
      await navigator.clipboard.writeText(lines.map((l) => `${l.name}\n${l.text}`).join("\n\n"));
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <>
      {lines.map((line) => (
        <CopyText key={line.id} label={label(line.name)} value={line.text} rows={rows} />
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={copyAll}>{t.copyAll}</Button>
        <p role="status" className="text-xs text-text-2">
          {state === "copied" ? t.copyAllDone : state === "failed" ? t.copyAllFailed : ""}
        </p>
      </div>
    </>
  );
}
