"use client";

import type { ProjectLine } from "@studio/core/work/projects";
import {
  AlertIcon,
  Badge,
  Button,
  buttonClasses,
  EmptyState,
  PlusIcon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { workText } from "../../lib/work-text";
import { useAppChoice } from "../shell/app-choice";
import { ProjectDialog } from "./project-dialog";
import { Due } from "./task-marks";
import { TasksHead } from "./tasks-head";
import { useWork } from "./work-context";

const t = workText.projects;

/** Every project with how far it is, what is late and what comes next. */
export function ProjectList({
  projects,
  hidden,
  app,
  archived,
}: {
  projects: ProjectLine[];
  /** Projects of other apps, left out while one app is chosen. */
  hidden: number;
  /** The app chosen for the whole Studio, or "". */
  app: string;
  archived: boolean;
}) {
  const { canManage } = useWork();
  const { choose } = useAppChoice();
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const start = (
    <Button variant="primary" onClick={() => setStarting(true)}>
      <PlusIcon size={16} />
      {workText.newProject.button}
    </Button>
  );
  return (
    <>
      <TasksHead current="/tasks/projects">
        {canManage && !archived && projects.length > 0 ? start : null}
      </TasksHead>
      {archived ? <h2 className="mb-2 text-md font-strong">{t.archivedTitle}</h2> : null}
      {projects.length > 0 ? (
        <div className="overflow-hidden rounded-lg bg-surface shadow-card">
          <Table label={archived ? t.archivedTitle : workText.parts.projects}>
            <TableHead>
              <tr>
                <TableHeaderCell>{t.columns.name}</TableHeaderCell>
                <TableHeaderCell>{t.columns.done}</TableHeaderCell>
                <TableHeaderCell className="phone:hidden">{t.columns.late}</TableHeaderCell>
                <TableHeaderCell className="phone:hidden">{t.columns.next}</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {projects.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="min-w-40">
                    <Link
                      href={`/tasks/projects/${p.id}`}
                      className="font-medium text-text no-underline [overflow-wrap:anywhere] hover:underline touch:inline-flex touch:min-h-tap touch:items-center"
                    >
                      {p.name}
                    </Link>
                    <div className="text-xs text-text-2">{p.app?.name ?? t.team}</div>
                    {/* A phone has no room for these two columns. */}
                    <div className="grid justify-items-start gap-1 pt-1.5 empty:hidden desktop:hidden">
                      <Late project={p} />
                      {p.next ? (
                        <div className="text-sm">
                          <span className="text-text-2">{t.nextIs}</span> <Next project={p} />
                        </div>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {t.doneOf(p.done, p.tasks)}
                  </TableCell>
                  <TableCell className="phone:hidden">
                    <Late project={p} />
                  </TableCell>
                  <TableCell className="min-w-44 phone:hidden">
                    <Next project={p} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : hidden > 0 ? (
        <EmptyState
          title={t.noneForApp}
          description={archived ? t.noneArchivedForApp : t.noneForAppBody}
          action={<Button onClick={() => choose("")}>{t.allApps}</Button>}
        />
      ) : archived ? (
        <p className="text-text-2">{t.noArchived}</p>
      ) : (
        <EmptyState
          title={workText.mine.noProjectTitle}
          description={canManage ? workText.mine.noProjectBody : workText.mine.noProjectAsk}
          action={canManage ? start : undefined}
        />
      )}
      <p className="mt-3">
        <Link
          href={archived ? "/tasks/projects" : "/tasks/projects?archived=1"}
          className={buttonClasses("plain")}
        >
          {archived ? t.showActive : t.showArchived}
        </Link>
      </p>
      <ProjectDialog
        open={starting}
        app={app}
        onClose={() => setStarting(false)}
        onDone={(id) => router.push(`/tasks/projects/${id}`)}
      />
    </>
  );
}

const Late = ({ project }: { project: ProjectLine }) =>
  project.late > 0 ? (
    <Badge tone="crit">
      <AlertIcon size={13} />
      {t.late(project.late)}
    </Badge>
  ) : null;

/** What has to be done first, with its day. */
const Next = ({ project }: { project: ProjectLine }) =>
  project.next ? (
    <>
      <Link
        href={`/tasks/projects/${project.id}?task=${project.next.id}`}
        className="text-text no-underline [overflow-wrap:anywhere] hover:underline touch:inline-flex touch:min-h-tap touch:items-center"
      >
        {project.next.name}
      </Link>
      <div>
        <Due task={{ dueOn: project.next.dueOn, done: false }} />
      </div>
    </>
  ) : project.done < project.tasks ? (
    <span className="text-text-2">{t.nothingNext}</span>
  ) : null;
