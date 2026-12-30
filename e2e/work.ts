import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { withDb } from "./db";

/** What the specs for projects and tasks share. */

export const cleanWork = () =>
  withDb(async (sql) => {
    await sql`delete from tasks where project_id is not null`;
    await sql`delete from projects`;
    await sql`delete from notifications`;
    await sql`update members set calendar_hides = '{tasks}'`;
  });

/** A day as the Studio under test counts them (WORKSPACE_TIME_ZONE in compose.test.yaml), so many days from today. */
export const day = (from: number) =>
  new Date(Date.now() + from * 864e5).toLocaleDateString("sv", { timeZone: "Europe/Berlin" });

type Seed = {
  name: string;
  state?: string;
  mine?: true;
  starts?: number;
  due?: number;
  priority?: "urgent" | "high" | "low";
  waitsFor?: string;
  weekly?: true;
  parts?: string[];
};
export type Seeded = { id: string; task: (name: string) => string; url: (more?: string) => string };

const STATES = ["To do", "In work", "With the client", "Done"];

/** A project with the states for a client and these tasks. "mine" gives a task to the owner. */
export async function seedProject(name: string, tasks: Seed[] = [], app?: string): Promise<Seeded> {
  const id = randomUUID();
  const ids = new Map(tasks.map((task) => [task.name, randomUUID()]));
  await withDb(async (sql) => {
    const owner = (await sql`select id from members where email = 'owner@example.com'`)[0]!.id as string;
    await sql`insert into projects ${sql({ id, name, app_slug: app ?? null, created_by: owner } as never)}`;
    const states = new Map(STATES.map((state) => [state, randomUUID()]));
    for (const [position, state] of STATES.entries())
      await sql`insert into project_states ${sql({ id: states.get(state)!, project_id: id, name: state, position, done: state === "Done" } as never)}`;
    for (const task of tasks) {
      const done = task.state === "Done";
      const due = task.due === undefined ? null : day(task.due);
      const row = {
        id: ids.get(task.name)!,
        project_id: id,
        state_id: states.get(task.state ?? "To do")!,
        name: task.name,
        person_id: task.mine ? owner : null,
        starts_on: task.starts === undefined ? null : day(task.starts),
        due_on: due,
        priority: task.priority ?? null,
        waits_for: task.waitsFor ? ids.get(task.waitsFor)! : null,
        repeat_every: task.weekly ? 1 : null,
        repeat_unit: task.weekly ? "week" : null,
        done_at: done ? new Date() : null,
        created_by: owner,
      };
      await sql`insert into tasks ${sql(row as never)}`;
      for (const [position, part] of (task.parts ?? []).entries())
        await sql`insert into task_parts ${sql({ task_id: row.id, name: part, position } as never)}`;
    }
  });
  return { id, task: (name) => ids.get(name)!, url: (more = "") => `/tasks/projects/${id}${more}` };
}

export async function openWork(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}
export const panel = (page: Page) => page.getByRole("dialog", { name: "Task", exact: true });
/** The names of the tasks below a heading of a list, or in a column of the board. */
export const under = (page: Page, head: string) =>
  page
    .getByRole("region", { name: new RegExp(`^${head}( \\d+)?$`) })
    .getByRole("listitem")
    .getByRole("link")
    .and(page.locator('[href*="task="]'))
    .allInnerTexts();
type Row = { id: string; state: string; due: string | null; done: boolean; deleted: boolean; note: string };
/** What the database holds for every task with this name, the oldest first. */
export const stored = (name: string) =>
  withDb(
    async (sql) =>
      (await sql`select t.id, s.name as state, t.due_on::text as due, t.done_at is not null as done,
                        t.deleted_at is not null as deleted, t.note
                 from tasks t join project_states s on s.id = t.state_id
                 where t.name = ${name} order by t.created_at`) as unknown as Row[],
  );
export const said = (page: Page, words: string) =>
  expect(page.getByText(words, { exact: true })).toBeVisible();
