"use client";

import type { State } from "@studio/core/work/projects";
import type { TaskLine } from "@studio/core/work/list";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  PlusIcon,
} from "@studio/ui";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { workText } from "../../lib/work-text";
import { Sideways } from "../docs/table/sideways";
import { Due, Marks, PriorityBadge } from "./task-marks";

const t = workText.task;

/**
 * One column for each state. A card is moved by mouse, or with its Move menu by touch and keyboard. On a phone the
 * columns stand below each other, so nothing has to be dragged sideways.
 */
export function TaskBoard({
  states,
  tasks,
  hrefOf,
  onOpen,
  onMove,
  onNew,
  under,
}: {
  states: State[];
  tasks: TaskLine[];
  hrefOf: (id: string) => string;
  onOpen: (id: string) => void;
  onMove: (task: TaskLine, state: State) => void;
  /** Absent for a project that takes no new tasks. */
  onNew?: ((stateId: string) => void) | undefined;
  /** Stands below the last column. */
  under?: ReactNode;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);

  const move = (task: TaskLine, state: State, by: "mouse" | "menu") => {
    if (task.stateId === state.id) return;
    onMove(task, state);
    // The card stands in another column now. Whoever moved it with the keyboard goes along with it.
    if (by === "menu")
      requestAnimationFrame(() =>
        board.current
          ?.querySelector<HTMLElement>(`[data-task="${CSS.escape(task.id)}"] [data-move]`)
          ?.focus(),
      );
  };

  return (
    <Sideways
      boxRef={board}
      className="flex snap-x snap-proximity gap-3 pb-2 phone:flex-col phone:overflow-visible"
    >
      {states.map((state) => {
        const here = tasks.filter((task) => task.stateId === state.id);
        const drop = dragged
          ? {
              onDragOver: (e: DragEvent) => {
                e.preventDefault();
                setOver(state.id);
              },
              onDragLeave: (e: DragEvent) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              },
              onDrop: (e: DragEvent) => {
                e.preventDefault();
                const task = tasks.find((x) => x.id === dragged);
                setDragged(null);
                setOver(null);
                if (task) move(task, state, "mouse");
              },
            }
          : {};
        return (
          <section
            key={state.id}
            aria-label={state.name}
            data-column={state.id}
            className={cn(
              "grid w-68 flex-none snap-start content-start gap-2 rounded-md bg-surface-2 p-2 phone:w-auto",
              over === state.id && "outline-2 -outline-offset-2 outline-text",
            )}
            {...drop}
          >
            <h2 className="flex min-h-7 items-center gap-2 px-1 font-sans text-sm font-medium">
              <span className="min-w-0 [overflow-wrap:anywhere]">{state.name}</span>
              <span className="text-xs font-normal tabular-nums text-text-2">{here.length}</span>
            </h2>
            {here.length > 0 ? (
              <ul className="m-0 grid list-none gap-2 p-0">
                {here.map((task) => (
                  <Card
                    key={task.id}
                    task={task}
                    href={hrefOf(task.id)}
                    states={states}
                    dragged={dragged === task.id}
                    onDrag={(on) => setDragged(on ? task.id : null)}
                    onOpen={() => onOpen(task.id)}
                    onMove={(to) => move(task, to, "menu")}
                  />
                ))}
              </ul>
            ) : null}
            {state.done ? (
              under
            ) : onNew ? (
              <Button
                variant="plain"
                aria-label={t.newIn(state.name)}
                className="justify-self-start"
                onClick={() => onNew(state.id)}
              >
                <PlusIcon size={16} />
                {t.new}
              </Button>
            ) : null}
          </section>
        );
      })}
    </Sideways>
  );
}

function Card({
  task,
  href,
  states,
  dragged,
  onDrag,
  onOpen,
  onMove,
}: {
  task: TaskLine;
  href: string;
  states: State[];
  dragged: boolean;
  onDrag: (on: boolean) => void;
  onOpen: () => void;
  onMove: (state: State) => void;
}) {
  return (
    <li
      data-task={task.id}
      draggable
      className={cn(
        "grid cursor-grab gap-1.5 rounded-md bg-surface px-2.5 py-2 text-sm shadow-card touch:cursor-auto",
        dragged && "opacity-50",
      )}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", task.name);
        onDrag(true);
      }}
      onDragEnd={() => onDrag(false)}
    >
      <a
        href={href}
        draggable={false}
        className={cn(
          "min-w-0 font-medium no-underline [overflow-wrap:anywhere] hover:underline touch:flex touch:min-h-tap touch:items-center",
          task.done ? "text-text-2" : "text-text",
        )}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          onOpen();
        }}
      >
        {task.name}
      </a>
      {task.priority || task.dueOn ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <PriorityBadge value={task.priority} />
          <Due task={task} />
        </div>
      ) : null}
      <Marks task={task} />
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-text-2">{task.person?.name ?? t.nobody}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="plain" data-move="" aria-label={t.moveLabel(task.name)} className="-my-1">
              {t.move}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent aria-label={t.moveTo(task.name)}>
            <DropdownMenuLabel className="max-w-64 [overflow-wrap:anywhere]">
              {t.moveTo(task.name)}
            </DropdownMenuLabel>
            {states.map((state) => (
              <DropdownMenuItem
                key={state.id}
                disabled={state.id === task.stateId}
                onSelect={() => onMove(state)}
              >
                {state.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
