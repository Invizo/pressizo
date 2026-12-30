import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { withDb } from "./db";

/** What the specs for tables share: a list of events with one column of nearly every kind. */

export const STAGES = [
  { id: "todo000000", name: "To do", tone: "neutral" },
  { id: "doing00000", name: "In progress", tone: "info" },
  { id: "done000000", name: "Done", tone: "ok" },
];
export const COLUMNS = [
  { id: "stage00000", kind: "choice", name: "Stage", choices: STAGES },
  { id: "day0000000", kind: "date", name: "Date" },
  { id: "cost000000", kind: "number", name: "Cost" },
  { id: "paid000000", kind: "tick", name: "Paid" },
  { id: "notes00000", kind: "text", name: "Notes" },
];
type Row = { title: string; stage?: string; day?: string; cost?: number; paid?: true; notes?: string };

/** The day of this month with this number, so that a calendar opens on it. */
export const dayOf = (n: number) =>
  `${new Date().toLocaleDateString("sv", { timeZone: "Europe/Berlin" }).slice(0, 7)}-${String(n).padStart(2, "0")}`;

const EVENTS = (): Row[] => [
  { title: "Spring fair", stage: "doing00000", day: dayOf(14), cost: 1200, paid: true },
  { title: "Customer breakfast", stage: "todo000000", day: dayOf(19), cost: 180.5, notes: "A quiet room" },
  { title: "Webinar", stage: "done000000", cost: 0 },
  { title: "Team day" },
];

export async function seedTable(
  title: string,
  { columns = COLUMNS, rows = EVENTS() }: { columns?: unknown[]; rows?: Row[] } = {},
): Promise<{ id: string; rowId: (title: string) => Promise<string> }> {
  const id = randomUUID();
  const body = { type: "doc", content: [] };
  await withDb(async (sql) => {
    const owner = (await sql`select id from members where email = 'owner@example.com'`)[0]!.id as string;
    await sql`insert into docs ${sql({ id, title, body, created_by: owner, updated_by: owner } as never)}`;
    const view = { id: "table00000", kind: "table", name: "Table", hidden: [], filters: [] };
    const views = [{ ...view, sort: null, group: null, date: null }];
    await sql`insert into doc_tables ${sql({ doc_id: id, columns, views } as never)}`;
    for (const [position, row] of rows.entries()) {
      const { title: name, stage, day, cost, paid, notes } = row;
      const all = {
        stage00000: stage,
        day0000000: day,
        cost000000: cost,
        paid000000: paid,
        notes00000: notes,
      };
      const values = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
      const place = { parent_id: id, table_id: id, position, created_by: owner, updated_by: owner };
      await sql`insert into docs ${sql({ title: name, body, values, ...place } as never)}`;
    }
  });
  return {
    id,
    rowId: async (name) =>
      (await withDb((sql) => sql`select id from docs where table_id = ${id} and title = ${name}`))[0]!
        .id as string,
  };
}

export const grid = (page: Page) => page.getByRole("grid");
export const rowOf = (page: Page, name: string) =>
  grid(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name }) });
/** The names of the rows as they stand there. */
export const names = (page: Page) =>
  grid(page)
    .locator("[data-row]")
    .getByRole("rowheader")
    .evaluateAll((all) => all.map((one) => one.querySelector("span")?.firstChild?.textContent ?? ""));
export const heads = (page: Page) => grid(page).getByRole("columnheader").allInnerTexts();
export const cell = (page: Page, row: string, column: string) =>
  rowOf(page, row).locator(`[data-column="${COLUMNS.find((c) => c.name === column)!.id}"]`);

export async function openTable(page: Page, id: string, more = ""): Promise<void> {
  await page.goto(`/docs/${id}${more}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("navigation", { name: "Views" })).toBeVisible();
}
export async function columnMenu(page: Page, column: string, ...items: string[]): Promise<void> {
  await page.getByRole("button", { name: `Column ${column}`, exact: true }).click();
  for (const item of items) await page.getByRole("menuitem", { name: item, exact: true }).click();
}
export async function addView(page: Page, kind: string): Promise<void> {
  await page.getByRole("button", { name: "Add a view" }).click();
  await page.getByRole("menuitem", { name: kind, exact: true }).click();
}
