"use client";

import type { Priority } from "@studio/core/work/days";
import { isDay } from "@studio/core/work/days";
import type { TaskDetail } from "@studio/core/work/list";
import type { TaskFields } from "@studio/core/work/tasks";
import {
  Button,
  CheckIcon,
  CloseIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  Input,
  LoadingState,
  MoreIcon,
  selectClass,
  Sheet,
  SheetContent,
  Textarea,
} from "@studio/ui";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { momentWords } from "../../lib/docs-text";
import { longDay } from "../../lib/day-label";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import {
  hoursOf,
  linksIn,
  minutesOf,
  repeatKey,
  repeatOf,
  REPEATS,
  repeatWords,
  type Sent,
} from "../../lib/work-view";
import { CommentField } from "./comment-field";
import { FilesDialog } from "./files-dialog";
import { useDraft, type Outcome } from "./use-draft";
import { useLive } from "./use-live";
import { useTaskActions, type Fields } from "./use-task-actions";
import { useWork } from "./work-context";

const t = workText.panel;
export type Detail = Sent<TaskDetail>;
type Loaded = { task: Detail | null };

/** One task at the side: everything about it, saved field by field. */
export function TaskPanel({
  id,
  here,
  onOpen,
  onClose,
  onChanged,
}: {
  id: string | null;
  /** The project whose page this is, so its name does not link to itself. */
  here?: string;
  onOpen: (id: string) => void;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent title={t.title} side="right" onEscapeKeyDown={escapeStays}>
        {id ? (
          <Task key={id} id={id} here={here} onOpen={onOpen} onClose={onClose} onChanged={onChanged} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** A field that is open in the panel, like the names after "@", takes Escape for itself. */
const escapeStays = (e: KeyboardEvent) => {
  if (document.activeElement?.closest("[data-escape]")) e.preventDefault();
};

type TaskProps = {
  id: string;
  here: string | undefined;
  onOpen: (id: string) => void;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
};

function Task({ id, onClose, ...props }: TaskProps) {
  const { csrfToken } = useWork();
  const live = useLive<Loaded>({ task: null }, () => workCall<Loaded>(`tasks/${id}`, csrfToken));
  const { reload } = live;
  useEffect(() => void reload(), [reload]);
  const { task } = live.data;
  if (live.gone)
    return (
      <EmptyState
        className="shadow-none"
        title={workText.gone.title}
        description={workText.gone.task}
        action={<Button onClick={onClose}>{workText.gone.close}</Button>}
      />
    );
  if (!task)
    return (
      <div className="p-4">
        {live.lost ? (
          <p role="alert" className="text-crit">
            {workText.failed}
          </p>
        ) : (
          <LoadingState what={t.loading} />
        )}
      </div>
    );
  return (
    <Shown
      {...props}
      task={task}
      onClose={onClose}
      reload={reload}
      patch={(change) => live.patch(({ task: now }) => ({ task: now && { ...now, ...change } }))}
    />
  );
}

function Shown({
  task,
  here,
  onOpen,
  onClose,
  onChanged,
  reload,
  patch,
}: Omit<TaskProps, "id"> & {
  task: Detail;
  reload: () => Promise<void>;
  patch: (change: Partial<Detail>) => void;
}) {
  const fieldId = useId();
  const { csrfToken, canFiles } = useWork();
  const [problems, setProblems] = useState<Partial<Record<keyof TaskFields, string>>>({});
  const [adding, setAdding] = useState(false);
  const everything = async () => {
    await Promise.all([reload(), onChanged()]);
  };
  const { say, send, move, remove } = useTaskActions(everything);
  const key = (name: string) => `${fieldId}-${name}`;

  /** Saves one field. Words about what is wrong stand under it. */
  const save = async <K extends keyof TaskFields>(
    name: K,
    value: TaskFields[K],
    was: TaskFields[K],
    shown?: Partial<Detail>,
  ): Promise<Outcome> => {
    if (shown) patch(shown);
    const answer = await send(task.id, { [name]: value } as Fields, { [name]: was });
    const changed = !answer.ok && answer.code === "changed";
    setProblems((now) => ({ ...now, [name]: answer.ok || changed ? undefined : answer.message }));
    if (changed && name !== "note") say(answer.message, "error");
    await everything();
    return answer.ok ? "saved" : changed ? "changed" : "refused";
  };
  /** Parts and comments have routes of their own. */
  const call = async (path: string, method: string, body?: unknown) => {
    const answer = await workCall(`tasks/${task.id}/${path}`, csrfToken, { method, body });
    if (!answer.ok) say(answer.message, "error");
    await everything();
    return answer.ok;
  };

  const { project, person, waitsFor, repeat } = task;
  const files = task.files.map((f) => f.id);
  const setFiles = (next: string[]) => void save("mediaIds", next, files);
  const people =
    person && !task.people.some((p) => p.id === person.id) ? [person, ...task.people] : task.people;
  const others =
    waitsFor && !task.others.some((o) => o.id === waitsFor.id) ? [waitsFor, ...task.others] : task.others;

  return (
    <div className="flex min-h-full flex-col">
      <div className="grid flex-1 content-start gap-5 p-4">
        <div className="grid gap-1">
          <NameField id={key("name")} value={task.name} error={problems.name} save={save} />
          <p className="text-sm text-text-2">
            {t.in}{" "}
            {project.id === here ? (
              <span className="text-text">{project.name}</span>
            ) : (
              <Link
                href={`/tasks/projects/${project.id}`}
                className="text-link underline touch:inline-flex touch:min-h-tap touch:items-center"
              >
                {project.name}
              </Link>
            )}
          </p>
        </div>
        {waitsFor ? (
          <p className="rounded-md bg-surface-2 px-3 py-2 text-sm">
            {t.waitsNote}{" "}
            <button
              type="button"
              className="font-medium text-link underline [overflow-wrap:anywhere] touch:min-h-tap"
              onClick={() => onOpen(waitsFor.id)}
            >
              {waitsFor.name}
            </button>
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-x-3 gap-y-3">
          <Field id={key("state")} label={t.state} error={problems.stateId}>
            <select
              className={selectClass}
              value={task.stateId}
              onChange={(e) => {
                const to = project.states.find((s) => s.id === e.target.value)!;
                patch({ stateId: to.id, done: to.done });
                void move(task, to);
              }}
            >
              {project.states.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id={key("person")} label={t.person} error={problems.personId}>
            <select
              className={selectClass}
              value={person?.id ?? ""}
              onChange={(e) => {
                const next = people.find((p) => p.id === e.target.value) ?? null;
                void save("personId", next?.id ?? null, person?.id ?? null, { person: next });
              }}
            >
              <option value="">{workText.task.nobody}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <DayField
            id={key("starts")}
            label={t.starts}
            name="startsOn"
            value={task.startsOn}
            error={problems.startsOn}
            save={save}
          />
          <DayField
            id={key("due")}
            label={t.due}
            name="dueOn"
            value={task.dueOn}
            error={problems.dueOn}
            save={save}
          />
          <Field id={key("priority")} label={t.priority} error={problems.priority}>
            <select
              className={selectClass}
              value={task.priority ?? ""}
              onChange={(e) => {
                const next = (e.target.value || null) as Priority | null;
                void save("priority", next, task.priority, { priority: next });
              }}
            >
              <PriorityOptions />
            </select>
          </Field>
          <HoursField
            id={key("planned")}
            value={task.plannedMinutes}
            error={problems.plannedMinutes}
            save={save}
          />
          <RepeatField id={key("again")} value={repeat} error={problems.repeat} save={save} />
          <Field id={key("waits")} label={t.waits} error={problems.waitsFor}>
            <select
              className={selectClass}
              value={waitsFor?.id ?? ""}
              onChange={(e) => {
                const next = others.find((o) => o.id === e.target.value) ?? null;
                void save("waitsFor", next?.id ?? null, waitsFor?.id ?? null, { waitsFor: next });
              }}
            >
              <option value="">{t.nothing}</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <NoteField id={key("note")} value={task.note} error={problems.note} save={save} />

        <Part title={t.parts}>
          <Parts
            steps={task.steps}
            onTick={(partId, done) => {
              patch({ steps: task.steps.map((s) => (s.id === partId ? { ...s, done } : s)) });
              void call(`parts/${partId}`, "PATCH", { done });
            }}
            onRename={(partId, name) => call(`parts/${partId}`, "PATCH", { name })}
            onDelete={(partId) => void call(`parts/${partId}`, "DELETE")}
            onAdd={(name) => call("parts", "POST", { names: [name] })}
          />
        </Part>

        {files.length > 0 || canFiles ? (
          <Part title={t.files}>
            {task.files.length > 0 ? (
              <ul className="m-0 grid list-none gap-1 p-0">
                {task.files.map(({ id, file }) => (
                  <li key={id} className="flex items-center gap-2 text-sm">
                    {file ? (
                      <a
                        href={`/api/media/${id}/file`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-link underline [overflow-wrap:anywhere] touch:min-h-tap"
                      >
                        {file.mimeType.startsWith("image/") ? (
                          <img
                            src={`/api/media/${id}/file?size=thumb`}
                            alt=""
                            width={48}
                            height={36}
                            className="h-9 w-12 flex-none rounded-sm bg-surface-2 object-cover"
                          />
                        ) : null}
                        {file.name}
                      </a>
                    ) : (
                      <span className="min-h-9 flex-1 content-center text-text-2">{t.fileGone}</span>
                    )}
                    <Button
                      variant="plain"
                      size="icon"
                      aria-label={t.removeFile(file?.name ?? t.files)}
                      onClick={() => setFiles(files.filter((f) => f !== id))}
                    >
                      <CloseIcon size={16} />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {problems.mediaIds ? (
              <p role="alert" className="text-xs font-medium text-crit">
                {problems.mediaIds}
              </p>
            ) : null}
            {canFiles ? (
              <Button className="justify-self-start" onClick={() => setAdding(true)}>
                {t.addFile}
              </Button>
            ) : null}
            <FilesDialog
              open={adding}
              has={files}
              onClose={() => setAdding(false)}
              onChoose={(id) => setFiles([...files, id])}
            />
          </Part>
        ) : null}

        <Part title={t.history}>
          <CommentField
            taskId={task.id}
            people={task.people}
            onSend={(text) => call("comments", "POST", { text })}
          />
          <History
            entries={task.history}
            onDelete={(commentId) => void call(`comments/${commentId}`, "DELETE")}
          />
        </Part>
      </div>

      <div className="sticky bottom-0 flex flex-wrap justify-between gap-2 border-t border-border bg-nav px-4 py-3">
        <Button
          onClick={() => {
            onClose();
            void remove(task);
          }}
        >
          {t.delete}
        </Button>
        {task.done ? (
          <Button onClick={() => void move(task, false)}>{t.reopen}</Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              onClose();
              void move(task, true);
            }}
          >
            <CheckIcon size={16} />
            {t.done}
          </Button>
        )}
      </div>
    </div>
  );
}

export const PriorityOptions = () => (
  <>
    <option value="urgent">{workText.priority.urgent}</option>
    <option value="high">{workText.priority.high}</option>
    <option value="">{workText.priority.none}</option>
    <option value="low">{workText.priority.low}</option>
  </>
);

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="grid gap-2">
    <h3 className="text-sm font-strong">{title}</h3>
    {children}
  </section>
);

type Save = <K extends keyof TaskFields>(
  name: K,
  value: TaskFields[K],
  was: TaskFields[K],
  shown?: Partial<Detail>,
) => Promise<Outcome>;
type Kept<T> = { id: string; value: T; error: string | undefined; save: Save };

/** Letters are saved a second after the last one, days sooner: whoever chooses a day looks at the page and not at it. */
const LETTERS = 1_000;
const DAYS = 600;

function NameField({ id, value, error, save }: Kept<string>) {
  const [needed, setNeeded] = useState(false);
  const field = useDraft(
    value,
    async (next, was) => {
      const name = next.trim();
      setNeeded(!name);
      return name ? save("name", name, was) : "refused";
    },
    LETTERS,
  );
  return (
    <Field id={id} label={<span className="sr-only">{t.name}</span>} error={needed ? t.nameNeeded : error}>
      <Textarea
        rows={1}
        maxLength={200}
        className="field-sizing-content min-h-0! resize-none text-md! font-strong touch:min-h-tap! touch:py-2.5"
        value={field.value}
        onChange={(e) => field.write(e.target.value.replace(/\n/g, " "))}
        onBlur={() => void field.commit()}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          void field.commit();
        }}
      />
    </Field>
  );
}

function NoteField({ id, value, error, save }: Kept<string>) {
  const field = useDraft(value, (next, was) => save("note", next, was), LETTERS);
  const links = linksIn(field.value);
  return (
    <div className="grid gap-2">
      <Field id={id} label={t.note} error={error}>
        <Textarea
          rows={4}
          maxLength={20_000}
          className="field-sizing-content max-h-[60vh]"
          value={field.value}
          onChange={(e) => field.write(e.target.value)}
          onBlur={() => void field.commit()}
        />
      </Field>
      {field.mine !== null ? (
        <div role="alert" className="grid gap-2 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">
          <p>{t.conflict}</p>
          <p className="max-h-40 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
            {field.mine}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={field.useMine}>{t.useMine}</Button>
            <Button onClick={field.dropMine}>{t.dropMine}</Button>
          </div>
        </div>
      ) : null}
      {links.length > 0 ? (
        <div className="grid gap-0.5 text-sm">
          <span className="text-xs text-text-2">{t.links}</span>
          <ul className="m-0 grid list-none gap-0.5 p-0">
            {links.map((link) => (
              <li key={link}>
                <OutLink href={link} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

const OutLink = ({ href }: { href: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer noopener"
    className="text-link underline [overflow-wrap:anywhere] touch:inline-flex touch:min-h-tap touch:items-center"
  >
    {href}
  </a>
);

function DayField({
  id,
  label,
  name,
  value,
  error,
  save,
}: Kept<string | null> & { label: string; name: "startsOn" | "dueOn" }) {
  const field = useDraft(
    value ?? "",
    // A browser gives half a year while somebody types one. That is no day yet, and nothing to complain about.
    async (next, was) => (next && !isDay(next) ? "refused" : save(name, next || null, was || null)),
    DAYS,
  );
  return (
    <Field id={id} label={label} error={error}>
      <Input
        type="date"
        max="2999-12-31"
        value={field.value}
        onChange={(e) => field.write(e.target.value)}
        onBlur={() => void field.commit()}
      />
    </Field>
  );
}

function HoursField({ id, value, error, save }: Kept<number | null>) {
  const [bad, setBad] = useState(false);
  const field = useDraft(
    hoursOf(value),
    async (next) => {
      const minutes = minutesOf(next);
      setBad(minutes === undefined);
      return minutes === undefined ? "refused" : save("plannedMinutes", minutes || null, value);
    },
    LETTERS,
  );
  return (
    <Field id={id} label={t.planned} error={bad ? t.plannedBad : error}>
      <Input
        inputMode="decimal"
        value={field.value}
        onChange={(e) => field.write(e.target.value)}
        onBlur={() => void field.commit()}
      />
    </Field>
  );
}

const OWN = "own";

function RepeatField({ id, value, error, save }: Kept<Detail["repeat"]>) {
  const known = REPEATS.some((r) => repeatKey(r) === repeatKey(value));
  const [own, setOwn] = useState(value?.unit === "day");
  const [days, setDays] = useState(value?.unit === "day" ? String(value.every) : "");
  const [bad, setBad] = useState(false);
  const set = (next: Detail["repeat"]) => void save("repeat", next, value, { repeat: next });
  const setNumber = () => {
    if (!days.trim()) return;
    const every = Number(days);
    const fine = Number.isInteger(every) && every >= 1 && every <= 365;
    setBad(!fine);
    if (fine && !(value?.unit === "day" && value.every === every)) set({ every, unit: "day" });
  };
  return (
    <>
      <Field id={id} label={t.again} error={error}>
        <select
          className={selectClass}
          value={own ? OWN : repeatKey(value)}
          onChange={(e) => {
            setOwn(e.target.value === OWN);
            if (e.target.value !== OWN) set(repeatOf(e.target.value));
          }}
        >
          <option value="">{workText.again.none}</option>
          {REPEATS.map((r) => (
            <option key={repeatKey(r)} value={repeatKey(r)}>
              {repeatWords(r)}
            </option>
          ))}
          {value && !known && value.unit !== "day" ? (
            <option value={repeatKey(value)}>{repeatWords(value)}</option>
          ) : null}
          <option value={OWN}>{workText.again.own}</option>
        </select>
      </Field>
      {own ? (
        <Field id={`${id}-days`} label={workText.again.days} error={bad ? workText.again.daysBad : undefined}>
          <Input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            onBlur={setNumber}
            onKeyDown={(e) => e.key === "Enter" && setNumber()}
          />
        </Field>
      ) : null}
    </>
  );
}

function Parts({
  steps,
  onTick,
  onRename,
  onDelete,
  onAdd,
}: {
  steps: Detail["steps"];
  onTick: (id: string, done: boolean) => void;
  onRename: (id: string, name: string) => Promise<boolean>;
  onDelete: (id: string) => void;
  onAdd: (name: string) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [renamed, setRenamed] = useState<{ id: string; name: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    const written = name.trim();
    if (!written) return field.current?.focus();
    // Empty at once, because the next part is typed while this one is saved.
    setName("");
    if (!(await onAdd(written))) setName((now) => now || written);
  }
  const rename = async () => {
    if (!renamed) return;
    const { id, name } = renamed;
    setRenamed(null);
    if (name.trim() && name.trim() !== steps.find((s) => s.id === id)?.name) await onRename(id, name.trim());
  };
  return (
    <>
      {steps.length > 0 ? (
        <ul className="m-0 grid list-none gap-0.5 p-0">
          {steps.map((step) => (
            <li key={step.id} className="flex items-center gap-1">
              {renamed?.id === step.id ? (
                <Input
                  autoFocus
                  data-escape=""
                  aria-label={t.partName}
                  value={renamed.name}
                  maxLength={200}
                  onChange={(e) => setRenamed({ id: step.id, name: e.target.value })}
                  onBlur={() => void rename()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void rename();
                    if (e.key === "Escape") setRenamed(null);
                  }}
                />
              ) : (
                <label className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm touch:min-h-tap">
                  <input
                    type="checkbox"
                    className="size-4 flex-none accent-primary"
                    checked={step.done}
                    onChange={(e) => onTick(step.id, e.target.checked)}
                  />
                  <span
                    className={
                      step.done
                        ? "text-text-2 line-through [overflow-wrap:anywhere]"
                        : "[overflow-wrap:anywhere]"
                    }
                  >
                    {step.name}
                  </span>
                </label>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="plain" size="icon" aria-label={t.partMore(step.name)}>
                    <MoreIcon size={16} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  // The field for the new name takes the focus, and the menu must not take it back.
                  onCloseAutoFocus={(e) => renamed && e.preventDefault()}
                >
                  <DropdownMenuItem onSelect={() => setRenamed({ id: step.id, name: step.name })}>
                    {t.rename}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onDelete(step.id)}>{t.deletePart}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="flex gap-2" onSubmit={(e) => void add(e)}>
        <Input
          ref={field}
          aria-label={t.newPart}
          placeholder={t.newPartHint}
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit">{t.add}</Button>
      </form>
    </>
  );
}

function History({
  entries,
  onDelete,
}: {
  entries: Detail["history"];
  onDelete: (commentId: string) => void;
}) {
  const { timeZone } = useWork();
  if (entries.length === 0) return null;
  return (
    <ol className="m-0 mt-1 grid list-none gap-3 p-0">
      {entries.map((entry) => (
        <li key={entry.id} className="grid gap-0.5 text-sm">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{entry.by ?? t.somebody}</span>
            <span className="text-xs text-text-2">{momentWords(entry.at, timeZone, new Date())}</span>
            {entry.kind === "comment" && entry.mine ? (
              <button
                type="button"
                className="ml-auto text-xs font-medium text-link hover:underline touch:min-h-tap touch:min-w-tap touch:text-sm"
                onClick={() => onDelete(entry.id)}
              >
                {t.deleteComment}
              </button>
            ) : null}
          </span>
          {entry.kind === "comment" ? (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              <WithLinks text={entry.text} />
            </p>
          ) : (
            <span className="text-text-2 [overflow-wrap:anywhere]">
              {happened(entry)}
              {entry.via ? `, ${workText.history.via(entry.via)}` : ""}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function happened(entry: Exclude<Detail["history"][number], { kind: "comment" }>): string {
  const h = workText.history;
  const { before, after } = entry;
  switch (entry.kind) {
    case "made":
      return h.made;
    case "restored":
      return h.restored;
    case "state":
      return h.state(before ?? t.nothing, after ?? t.nothing);
    case "person":
      return before && after
        ? h.passed(before, after)
        : after
          ? h.given(after)
          : h.taken(before ?? t.somebody);
    case "due":
      return before && after
        ? h.dayMoved(longDay(before), longDay(after))
        : after
          ? h.dayFirst(longDay(after))
          : h.dayGone(longDay(before!));
  }
}

function WithLinks({ text }: { text: string }) {
  const links = linksIn(text);
  if (links.length === 0) return text;
  // The longest first, so an address is not cut by another one that begins like it.
  const cut = new RegExp(
    `(${[...links]
      .sort((a, b) => b.length - a.length)
      .map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})`,
  );
  return text
    .split(cut)
    .map((piece, i) => (links.includes(piece) ? <OutLink key={i} href={piece} /> : piece));
}
