"use client";

import type { ProjectTasks, TaskLine } from "@studio/core/work/list";
import type { TaskPerson } from "@studio/core/work/people";
import type { Project, State } from "@studio/core/work/projects";
import {
  Button,
  ChevronLeftIcon,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  MoreIcon,
  PlusIcon,
  useToast,
} from "@studio/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import { LOOK_COOKIE, lookOf, LOOKS, NOBODY, type Look } from "../../lib/work-view";
import { PageHeader } from "../page-header";
import { filterBox, filterSelect, switchPart, switchTrack } from "../toolbar-classes";
import { DeletedTasks } from "./deleted-tasks";
import { NewTaskDialog } from "./new-task-dialog";
import { ProjectDialog } from "./project-dialog";
import { StatesDialog } from "./states-dialog";
import { TaskBoard } from "./task-board";
import { TaskLines } from "./task-line";
import { TaskPanel } from "./task-panel";
import { TaskRow, TaskRows } from "./task-row";
import { useLive } from "./use-live";
import { addressWith, useOpenTask } from "./use-open-task";
import { useTaskActions } from "./use-task-actions";
import { useWork } from "./work-context";

const t = workText.project;
type Loaded = ProjectTasks & { project: Project };
const A_YEAR = 365 * 24 * 60 * 60;

/** One project: its tasks as a list, a board or a timeline, for everybody or for one person. */
export function ProjectPage({
  initial,
  people,
  remembered,
}: {
  initial: Loaded;
  people: TaskPerson[];
  /** The look chosen last, on any project. */
  remembered: string | undefined;
}) {
  const { csrfToken, canManage: manages } = useWork();
  const router = useRouter();
  const { show } = useToast();
  const params = useSearchParams();
  const id = initial.project.id;
  const allDone = useRef(false);
  const { data, lost, gone, reload, patch } = useLive(initial, () =>
    workCall<Loaded>(`projects/${id}${allDone.current ? "?done=all" : ""}`, csrfToken),
  );
  const panel = useOpenTask();
  const { move, say } = useTaskActions(reload);
  const [last, setLast] = useState(remembered);
  /** The state a new task starts in; "" for the first one, null while no task is written. */
  const [adding, setAdding] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"edit" | "states" | "deleted" | null>(null);

  const { project } = data;
  const canManage = manages && project.changeable;
  const look = lookOf(params.get("look") ?? undefined, last);
  const who = params.get("person") ?? "";
  const tasks = data.tasks.filter((task) =>
    who === "" ? true : who === NOBODY ? !task.person : task.person?.id === who,
  );
  const hrefOf = (task: string) => `/tasks/projects/${id}?task=${task}`;
  const choose = (to: Look) => {
    const secure = location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${LOOK_COOKIE}=${to}; path=/tasks; max-age=${A_YEAR}; samesite=lax${secure}`;
    setLast(to);
    window.history.replaceState(null, "", addressWith({ look: to }));
  };
  const only = (person: string) => window.history.replaceState(null, "", addressWith({ person }));

  const put = (task: TaskLine, state: State) => {
    patch((now) => ({
      ...now,
      tasks: now.tasks.map((x) => (x.id === task.id ? { ...x, stateId: state.id, done: state.done } : x)),
    }));
    void move(task, state);
  };
  async function archive(archived: boolean) {
    const answer = await workCall(`projects/${id}/archive`, csrfToken, {
      method: "POST",
      body: { archived },
    });
    if (!answer.ok) return say(answer.message, "error");
    show({
      title: archived ? t.archived(project.name) : t.back2(project.name),
      tone: "success",
      group: "tasks",
      ...(archived && {
        action: {
          label: workText.undo,
          altText: workText.undoProject,
          onSelect: () => void archive(false),
        },
      }),
    });
    await reload();
    router.refresh();
  }

  // Whoever left the team, or lost the app, can still have tasks here.
  const others = data.tasks.flatMap(({ person }) =>
    person && !people.some((p) => p.id === person.id) ? [person] : [],
  );
  const inFilter = [...people, ...new Map(others.map((p) => [p.id, p])).values()];

  if (gone)
    return (
      <EmptyState
        title={workText.gone.title}
        description={workText.gone.project}
        action={<Button onClick={() => router.push("/tasks/projects")}>{workText.gone.toProjects}</Button>}
      />
    );

  const more =
    data.moreDone > 0 ? (
      <Button
        variant="plain"
        className="justify-self-start"
        onClick={() => {
          allDone.current = true;
          void reload();
        }}
      >
        {t.moreDone(data.moreDone)}
      </Button>
    ) : null;

  return (
    <>
      <Link
        href="/tasks/projects"
        className="mb-1 inline-flex min-h-8 items-center gap-1 text-sm text-link no-underline hover:underline touch:min-h-tap"
      >
        <ChevronLeftIcon size={16} />
        {t.back}
      </Link>
      <PageHeader title={project.name} description={project.app?.name ?? t.team}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" aria-label={t.more}>
              <MoreIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {canManage ? (
              <>
                <DropdownMenuItem onSelect={() => setDialog("edit")}>{t.edit}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("states")}>{t.states}</DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuItem onSelect={() => setDialog("deleted")}>{t.deleted}</DropdownMenuItem>
            {canManage ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void archive(!project.archived)}>
                  {project.archived ? t.unarchive : t.archive}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {project.archived ? null : (
          <Button variant="primary" onClick={() => setAdding("")}>
            <PlusIcon size={16} />
            {workText.newTask.title}
          </Button>
        )}
      </PageHeader>
      {project.archived ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md bg-surface-2 px-3 py-2 text-sm">
          <p className="flex-1">{t.archivedNote}</p>
          {canManage ? <Button onClick={() => void archive(false)}>{t.unarchive}</Button> : null}
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label={t.looks.label} className={switchTrack}>
          {LOOKS.map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={look === one}
              className={switchPart(look === one)}
              onClick={() => choose(one)}
            >
              {t.looks[one]}
            </button>
          ))}
        </div>
        <label className={cn(filterBox, "max-w-full")}>
          <span className="flex-none">{t.of}</span>
          <select
            className={cn(filterSelect, "[field-sizing:content]")}
            value={who}
            onChange={(e) => only(e.target.value)}
          >
            <option value="">{t.everybody}</option>
            <option value={NOBODY}>{t.nobody}</option>
            {inFilter.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {lost ? (
          <p role="status" className="text-sm text-text-2">
            {workText.reachLost}
          </p>
        ) : null}
      </div>

      {tasks.length === 0 && (who !== "" || look !== "board") ? (
        who === "" ? (
          <EmptyState
            title={t.emptyTitle}
            description={t.emptyBody}
            action={
              project.archived ? undefined : (
                <Button onClick={() => setAdding("")}>{workText.newTask.title}</Button>
              )
            }
          />
        ) : (
          <EmptyState
            title={who === NOBODY ? t.noOwnerTitle : t.nobodyTitle}
            description={who === NOBODY ? t.noOwnerBody : t.nobodyBody}
            action={<Button onClick={() => only("")}>{t.showEverybody}</Button>}
          />
        )
      ) : look === "board" ? (
        <TaskBoard
          states={project.states}
          tasks={tasks}
          hrefOf={hrefOf}
          onOpen={panel.open}
          onMove={put}
          onNew={project.archived ? undefined : setAdding}
          under={more}
        />
      ) : look === "line" ? (
        <TaskLines tasks={tasks} hrefOf={hrefOf} onOpen={panel.open} />
      ) : (
        <div className="grid gap-5">
          {project.states.map((state) => {
            const here = tasks.filter((task) => task.stateId === state.id);
            if (here.length === 0) return null;
            return (
              <section key={state.id} aria-labelledby={`state-${state.id}`} className="grid gap-2">
                <h2 id={`state-${state.id}`} className="text-md font-strong [overflow-wrap:anywhere]">
                  {state.name}{" "}
                  <span className="text-sm font-normal tabular-nums text-text-2">{here.length}</span>
                </h2>
                <TaskRows label={state.name}>
                  {here.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      person
                      href={hrefOf(task.id)}
                      onOpen={() => panel.open(task.id)}
                      onTick={(done) => put(task, done ? project.states.at(-1)! : project.states[0]!)}
                    />
                  ))}
                </TaskRows>
                {state.done ? more : null}
              </section>
            );
          })}
        </div>
      )}

      <TaskPanel id={panel.id} here={id} onOpen={panel.open} onClose={panel.close} onChanged={reload} />
      <NewTaskDialog
        open={adding !== null}
        projects={[project]}
        stateId={adding || undefined}
        onClose={() => setAdding(null)}
        onAdded={reload}
        onOpenTask={panel.open}
      />
      <ProjectDialog
        open={dialog === "edit"}
        project={project}
        onClose={() => setDialog(null)}
        onDone={async () => {
          await reload();
          router.refresh();
        }}
      />
      <StatesDialog
        open={dialog === "states"}
        project={project}
        counts={countIn(data)}
        onClose={() => setDialog(null)}
        onDone={reload}
      />
      <DeletedTasks
        projectId={id}
        open={dialog === "deleted"}
        onClose={() => setDialog(null)}
        onChanged={reload}
      />
    </>
  );
}

/** Tasks in each state. The done ones that were not sent stand in the last one. */
function countIn({ project, tasks, moreDone }: Loaded): Record<string, number> {
  const counts = Object.fromEntries(project.states.map((s) => [s.id, s.done ? moreDone : 0]));
  for (const task of tasks) counts[task.stateId] = (counts[task.stateId] ?? 0) + 1;
  return counts;
}
