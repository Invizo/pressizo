import { expect, test, type Page } from "@playwright/test";
import { openInTheme, seriousViolations, THEMES } from "./axe";
import { withDb } from "./db";
import { cleanWork, day, openWork, panel, said, seedProject, stored, under } from "./work";

// Change projects-and-support, task 2.6: projects as a list, a board and a timeline, and everything about one task.

const GIL = "gil.work@example.com";
const clean = async () => {
  await cleanWork();
  await withDb((sql) => sql`delete from members where email = ${GIL}`);
};
test.beforeEach(clean);
test.afterAll(clean);

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 761;
const wide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true }).click();
const BAKERY = [
  { name: "Get the texts", state: "With the client", mine: true, starts: -9, due: -3, priority: "urgent" },
  { name: "Design", state: "In work", starts: -5, due: 0, priority: "high" },
  { name: "Build the pages", mine: true, starts: 4, due: 12, waitsFor: "Design" },
  { name: "Move the domain", mine: true, priority: "low" },
  { name: "Weekly call", mine: true, due: 1, weekly: true, parts: ["Agenda", "Minutes"] },
  { name: "Kick-off", state: "Done", mine: true, due: -12 },
] as const;
const bakery = () => seedProject("Bakery website", [...BAKERY]);

test("the first project and its first tasks", async ({ page }) => {
  await openWork(page, "/tasks");
  await expect(page.getByText("No project yet")).toBeVisible();
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog");
  // On a phone the keyboard would cover the dialog, so no field has the focus there.
  if (!isPhone(page)) await expect(dialog.getByLabel("Name")).toBeFocused();
  await dialog.getByRole("button", { name: "Create the project" }).click();
  await expect(dialog.getByText("Give the project a name.")).toBeVisible();
  await dialog.getByLabel("Name").fill("Bakery website");
  await dialog.getByRole("radio", { name: /Work for a client/ }).check();
  await dialog.getByRole("button", { name: "Create the project" }).click();
  await page.waitForURL(/\/tasks\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bakery website");
  await expect(page.getByText("No task yet")).toBeVisible();

  await page.getByRole("button", { name: "New task" }).first().click();
  const name = dialog.getByLabel("What has to be done");
  if (!isPhone(page)) await expect(name).toBeFocused();
  await name.press("Enter");
  await expect(dialog.getByText("Give the task a name.")).toBeVisible();
  await name.fill("Get the texts");
  await dialog.getByLabel("Due").fill(day(3));
  await dialog.getByRole("button", { name: "Add and write another" }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("");
  await page.keyboard.type("Photos of the");
  await said(page, "Task added to Bakery website");
  await expect(name).toHaveValue("Photos of the");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toBeHidden();
  expect(await under(page, "To do")).toEqual(["Get the texts"]);

  await page.getByRole("button", { name: "New task" }).first().click();
  await name.fill("Photos of the shop");
  await name.press("Enter");
  await said(page, "Task added to Bakery website");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(panel(page).getByLabel("Name")).toHaveValue("Photos of the shop");
  await page.goBack();
  await expect(panel(page)).toBeHidden();
  await expect(page).toHaveURL(/\/tasks\/projects\/[0-9a-f-]{36}$/);
  expect(await wide(page)).toBeLessThanOrEqual(0);
});

test("My tasks in the order of their days, and a tick that is taken back", async ({ page }) => {
  await bakery();
  await openWork(page, "/tasks");
  expect(await under(page, "Late")).toEqual(["Get the texts"]);
  expect(await under(page, "Next")).toEqual(["Weekly call"]);
  expect(await under(page, "Without a day")).toEqual(["Move the domain"]);
  await expect(page.getByText("3 days late").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("1 task waits for another one.")).toBeVisible();
  await page.getByRole("button", { name: "Show it" }).click();
  await expect.poll(() => under(page, "Next")).toEqual(["Weekly call", "Build the pages"]);

  // A task that comes again: the next one is made, and taken back with the tick.
  await page.getByRole("checkbox", { name: "Done: Weekly call" }).check();
  await said(page, "Done: Weekly call");
  await expect
    .poll(async () => (await stored("Weekly call")).map((t) => [t.due, t.done]))
    .toEqual([
      [day(1), true],
      [day(8), false],
    ]);
  await undo(page);
  await expect
    .poll(async () => (await stored("Weekly call")).filter((t) => !t.deleted).map((t) => [t.due, t.done]))
    .toEqual([[day(1), false]]);
  await expect(page.getByRole("checkbox", { name: "Done: Weekly call" })).not.toBeChecked();
  expect(await wide(page)).toBeLessThanOrEqual(0);
});

test("list, board and timeline say the same, for everybody and for one person", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url());
  const late = page.getByText(/3 days late/).filter({ visible: true });
  for (const look of ["List", "Board", "Timeline"]) {
    await page.getByRole("button", { name: look, exact: true }).click();
    await expect(late.first()).toBeVisible();
    expect(await wide(page)).toBeLessThanOrEqual(0);
  }
  await expect(page.getByText("1 task without a day is not shown here.")).toBeVisible();

  // The look stays for the next visit, on this project and on others.
  await openWork(page, project.url());
  await expect(page.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByLabel("Tasks of").selectOption({ label: "Nobody" });
  await expect.poll(() => under(page, "In work")).toEqual(["Design"]);
  expect(await under(page, "To do")).toEqual([]);
  await page.reload();
  await expect.poll(() => under(page, "In work")).toEqual(["Design"]);
  await page.getByLabel("Tasks of").selectOption({ label: "Everybody" });
  await expect
    .poll(() => under(page, "To do"))
    .toEqual(["Weekly call", "Build the pages", "Move the domain"]);
});

test("a task is moved with its menu, and by mouse where there is one", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url("?look=board"));
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  const [first, second] = [await column("To do").boundingBox(), await column("In work").boundingBox()];
  if (isPhone(page)) expect(second!.x).toBe(first!.x);
  else expect(second!.y).toBe(first!.y);

  const move = page.getByRole("button", { name: "Move Move the domain" });
  await move.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "With the client" }).press("Enter");
  await said(page, "Move the domain: With the client");
  await expect.poll(async () => (await stored("Move the domain"))[0]!.state).toBe("With the client");
  await expect(column("With the client").getByRole("button", { name: "Move Move the domain" })).toBeFocused();
  await undo(page);
  await expect.poll(async () => (await stored("Move the domain"))[0]!.state).toBe("To do");

  // One that waits for another can still be moved. The Studio says what it waited for and does not stop it.
  await page.getByRole("button", { name: "Move Build the pages" }).click();
  await page.getByRole("menuitem", { name: "Done" }).click();
  await said(page, "Done: Build the pages");
  await said(page, '"Design" is still open, and this one waited for it.');
  await undo(page);
  await expect.poll(async () => (await stored("Build the pages"))[0]!.state).toBe("To do");

  // Undo takes back only what it did: not what somebody else has done with the task since.
  await move.click();
  await page.getByRole("menuitem", { name: "In work" }).click();
  await said(page, "Move the domain: In work");
  await withDb(
    (sql) => sql`
      update tasks t set state_id = s.id from project_states s
      where t.id = ${project.task("Move the domain")} and s.project_id = t.project_id and s.name = 'With the client'`,
  );
  await undo(page);
  await said(page, "Somebody changed this task since you opened it, so nothing was overwritten.");
  expect((await stored("Move the domain"))[0]!.state).toBe("With the client");

  if (isPhone(page)) return;
  await page.locator("[data-task]", { hasText: "Build the pages" }).dragTo(column("In work"));
  await said(page, "Build the pages: In work");
  await expect.poll(() => under(page, "In work")).toContain("Build the pages");
});

test("everything about a task is saved field by field", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url("?look=list"));
  await page.getByRole("link", { name: "Move the domain" }).click();
  const task = panel(page);
  await task.getByLabel("Name").fill("Move the domain and the mail");
  await task.getByLabel("Name").press("Enter");
  await task.getByLabel("Due").fill(day(20));
  await task.getByLabel("Planned hours").fill("1,5");
  await task.getByLabel("Priority").selectOption({ label: "High" });
  await task.getByLabel("Comes again").selectOption({ label: "Every month" });
  await task.getByLabel("Waits for").selectOption({ label: "Design" });
  await task.getByLabel("What is to do").fill("Look at https://example.com/dns first");
  await expect(task.getByRole("link", { name: "https://example.com/dns" })).toBeVisible();

  await task.getByLabel("New part").fill("Ask for the code");
  await task.getByLabel("New part").press("Enter");
  await task.getByLabel("New part").fill("Change the entries");
  await task.getByRole("button", { name: "Add", exact: true }).click();
  await task.getByRole("checkbox", { name: "Ask for the code" }).check();
  await task.getByRole("button", { name: "More for Change the entries" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(task.getByLabel("Name of the part")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(task).toBeVisible();
  await task.getByRole("button", { name: "More for Change the entries" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await task.getByLabel("Name of the part").fill("Change the DNS entries");
  await page.keyboard.press("Enter");
  await expect(task.getByRole("checkbox", { name: "Change the DNS entries" })).toBeVisible();
  await task.getByLabel("Comment", { exact: true }).fill("Friday is best");
  await task.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(task.getByText("Friday is best")).toBeVisible();

  await page.reload();
  await expect(task.getByLabel("Name")).toHaveValue("Move the domain and the mail");
  await expect(task.getByLabel("Due")).toHaveValue(day(20));
  await expect(task.getByLabel("Planned hours")).toHaveValue("1.5");
  await expect(task.getByLabel("Priority")).toHaveValue("high");
  await expect(task.getByLabel("Comes again").locator("option:checked")).toHaveText("Every month");
  await expect(task.getByLabel("Waits for").locator("option:checked")).toHaveText("Design");
  await expect(task.getByLabel("What is to do")).toHaveValue("Look at https://example.com/dns first");
  await expect(task.getByRole("checkbox", { name: "Ask for the code" })).toBeChecked();
  await expect(task.getByRole("checkbox", { name: "Change the DNS entries" })).not.toBeChecked();
  await expect(task.getByText(/set the day to/)).toBeVisible();

  // What it waits for opens in the same place, and Escape leads back to the project.
  await task.getByRole("button", { name: "Design", exact: true }).click();
  await expect(task.getByLabel("Name")).toHaveValue("Design");
  await task.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Escape");
  await expect(task).toBeHidden();
  await expect(page.getByText("1 of 2 parts").filter({ visible: true })).toBeVisible();
});

test("words of somebody else are never written over", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url(`?task=${project.task("Design")}`));
  const note = panel(page).getByLabel("What is to do");
  await note.fill("Mine");
  await withDb(
    (sql) =>
      sql`update tasks set note = 'Theirs', revision = revision + 1 where id = ${project.task("Design")}`,
  );
  await note.blur();
  await expect(note).toHaveValue("Theirs");
  await expect(panel(page).getByText(/Somebody changed this while you wrote/)).toBeVisible();
  expect((await stored("Design"))[0]!.note).toBe("Theirs");
  await panel(page).getByRole("button", { name: "Put mine in" }).click();
  await expect.poll(async () => (await stored("Design"))[0]!.note).toBe("Mine");
  await expect(note).toHaveValue("Mine");
});

test("somebody is told with an @", async ({ page }) => {
  await withDb(
    (sql) => sql`insert into members (email, name, role_id, status)
                 select ${GIL}, 'Gil Example', id, 'active' from roles where built_in_key = 'writer'`,
  );
  const project = await bakery();
  await openWork(page, project.url(`?task=${project.task("Design")}`));
  const field = panel(page).getByLabel("Comment", { exact: true });
  await field.click();
  await page.keyboard.type("Please look, @gi");
  const names = page.getByRole("listbox", { name: "People to mention" });
  await expect(names.getByRole("option")).toHaveText(["Gil Example"]);
  await page.keyboard.press("Escape");
  await expect(names).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.type("l");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("Please look, @Gil Example ");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(panel(page).getByText("Please look, @Gil Example")).toBeVisible();
  const told = () =>
    withDb(
      (sql) =>
        sql`select n.link from notifications n join members m on m.id = n.member_id where m.email = ${GIL}`,
    );
  await expect
    .poll(async () => (await told()).map((n) => n.link as string))
    .toEqual([expect.stringContaining(project.task("Design"))]);
});

test("a deleted task comes back, from the message and from the list", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url(`?look=list&task=${project.task("Design")}`));
  await panel(page).getByRole("button", { name: "Delete", exact: true }).click();
  await said(page, "Deleted: Design");
  await expect.poll(() => under(page, "In work").catch(() => [])).toEqual([]);
  await undo(page);
  await expect.poll(() => under(page, "In work")).toEqual(["Design"]);

  await page.getByRole("link", { name: "Design" }).click();
  await panel(page).getByRole("button", { name: "Delete", exact: true }).click();
  await said(page, "Deleted: Design");
  await page.getByRole("button", { name: "More for this project" }).click();
  await page.getByRole("menuitem", { name: "Deleted tasks" }).click();
  await page.getByRole("button", { name: "Bring back Design" }).click();
  await expect.poll(async () => (await stored("Design"))[0]!.deleted).toBe(false);
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect.poll(() => under(page, "In work")).toEqual(["Design"]);

  await openWork(page, project.url("?task=00000000-0000-4000-8000-000000000000"));
  await expect(panel(page).getByText("Not there any more")).toBeVisible();
});

test("states are renamed, added and removed, and it says where the tasks will stand", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url("?look=board"));
  await page.getByRole("button", { name: "More for this project" }).click();
  await page.getByRole("menuitem", { name: "Change the states" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Remove With the client" }).click();
  await expect(dialog.getByText('1 task of "With the client" will stand in "In work".')).toBeVisible();
  await dialog.getByRole("button", { name: "Add a state" }).click();
  await expect(dialog.getByLabel("State 3", { exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Give this state a name.")).toBeVisible();
  await page.keyboard.type("Testing");
  await dialog.getByLabel("State for what is done").fill("Finished");
  await dialog.getByRole("button", { name: "Move Testing up" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await said(page, "States saved");
  await expect.poll(async () => (await stored("Get the texts"))[0]!.state).toBe("In work");
  await expect(page.locator("[data-column]")).toHaveCount(4);
  expect(await page.locator("[data-column] h2 span:first-child").allInnerTexts()).toEqual([
    "To do",
    "Testing",
    "In work",
    "Finished",
  ]);
});

test("an archived project leaves My tasks and comes back", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url());
  await page.getByRole("button", { name: "More for this project" }).click();
  await page.getByRole("menuitem", { name: "Archive the project" }).click();
  await said(page, "Archived: Bakery website");
  await expect(page.getByText("This project is archived.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /^New task/ })).toHaveCount(0);
  await openWork(page, "/tasks");
  await expect(page.getByText("No project yet")).toBeVisible();
  await openWork(page, "/tasks/projects");
  await page.getByRole("link", { name: "Show archived projects" }).click();
  await page.getByRole("link", { name: "Bakery website" }).click();
  await page.getByRole("button", { name: "Bring it back" }).click();
  await said(page, "Back again: Bakery website");
  await openWork(page, "/tasks");
  expect(await under(page, "Late")).toEqual(["Get the texts"]);
});

test("a picture is put on a task and taken off again", async ({ page }) => {
  const project = await bakery();
  await openWork(page, project.url(`?task=${project.task("Design")}`));
  await panel(page).getByRole("button", { name: "Add a file" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a file" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "first-idea.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  const file = panel(page).getByRole("link", { name: /first-idea/ });
  await expect(file).toBeVisible();
  await panel(page)
    .getByRole("button", { name: /^Take first-idea.* off the task$/ })
    .click();
  await expect(file).toBeHidden();
  await withDb((sql) => sql`delete from media where file_name like 'first-idea%'`);
});

for (const theme of THEMES) {
  test(`no serious accessibility problem, ${theme}`, async ({ page }) => {
    const project = await bakery();
    await openInTheme(page, "/tasks", theme);
    await page.waitForLoadState("networkidle");
    expect(await seriousViolations(page)).toEqual([]);
    await openWork(page, "/tasks/projects");
    expect(await seriousViolations(page)).toEqual([]);
    for (const look of ["list", "board", "line"]) {
      await openWork(page, project.url(`?look=${look}`));
      expect(await seriousViolations(page), look).toEqual([]);
    }
    await openWork(page, project.url(`?task=${project.task("Weekly call")}`));
    await expect(panel(page).getByLabel("Name")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("while a page of Tasks loads, it says what is coming", async ({ page }) => {
  await bakery();
  await openWork(page, "/tasks");
  let release = () => {};
  let held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/tasks\/projects.*_rsc=/, async (route) => {
    if (!route.request().headers()["next-router-prefetch"]) await held;
    await route.continue();
  });
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Projects", exact: true }).click();
  await expect(main.getByRole("status").filter({ hasText: "projects" })).toBeVisible();
  // The heading and the two parts stay where they are.
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Tasks");
  await expect(main.getByRole("link", { name: "Projects", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  release();
  await expect(main.getByRole("link", { name: "Bakery website" })).toBeVisible();

  held = new Promise<void>((resolve) => (release = resolve));
  await main.getByRole("link", { name: "Bakery website" }).click();
  await expect(main.getByRole("status").filter({ hasText: "the project" })).toBeVisible();
  release();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Bakery website");
});

test("everything about projects and tasks has 44 px for a finger", async ({ page }) => {
  test.skip(!isPhone(page), "a mouse needs less");
  const project = await bakery();
  // What answers a finger, not what is drawn: the name of a task covers its row, a tick box has its label.
  const small = (where = page.locator("main")) =>
    where.locator("button, a[href], input, select, textarea").evaluateAll((all) =>
      all.flatMap((one) => {
        if (!one.checkVisibility() || getComputedStyle(one).display === "inline") return [];
        one.scrollIntoView({ block: "center", inline: "center" });
        const { x, y, width, height } = one.getBoundingClientRect();
        const [midX, midY] = [x + Math.min(width / 2, 60), y + height / 2];
        const answers = (dx: number, dy: number) => {
          const met = document.elementFromPoint(midX + dx, midY + dy);
          return !!met && (one.contains(met) || met.closest("label")?.control === one);
        };
        const reach = (dx: number, dy: number) => {
          let steps = 0;
          while (steps < 44 && answers(dx * (steps + 1), dy * (steps + 1))) steps++;
          return steps;
        };
        const [wide, high] = [1 + reach(-1, 0) + reach(1, 0), 1 + reach(0, -1) + reach(0, 1)];
        const name = one.getAttribute("aria-label") ?? one.textContent;
        return wide >= 43 && high >= 43 ? [] : [`${one.tagName} ${name} ${wide}x${high}`];
      }),
    );
  for (const path of [
    "/tasks",
    "/tasks/projects",
    ...["list", "board", "line"].map((l) => project.url(`?look=${l}`)),
  ]) {
    await openWork(page, path);
    expect(await small(), path).toEqual([]);
  }
  await openWork(page, project.url(`?task=${project.task("Weekly call")}`));
  await expect(panel(page).getByLabel("Name")).toBeVisible();
  expect(await small(panel(page))).toEqual([]);
});

test("tasks stand in the Calendar on their day, move there, and one tick box leaves them out", async ({
  page,
}) => {
  await seedProject("Acme", [
    { name: "Send the texts", due: 2, mine: true },
    { name: "Old one", due: 2, state: "Done" },
    { name: "Without a day" },
    { name: "Missed", due: -30 },
  ]);
  const items = page.getByTestId("calendar-item");
  const on = (from: number) => page.locator(`[data-day="${day(from)}"]:visible`).getByTestId("calendar-item");
  await openWork(page, `/calendar?view=week&date=${day(2)}`);
  // The Calendar is for posts first, so each member switches tasks on for themselves.
  const shown = page.getByRole("checkbox", { name: "2 tasks" });
  await expect(shown).not.toBeChecked();
  await expect(items).toHaveCount(0);
  await shown.click();
  await expect(on(2)).toHaveText([/Acme\s*Send the texts/, /Acme\s*Done\s*Old one/]);
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(await seriousViolations(page)).toEqual([]);

  await on(2).first().click();
  const dialog = page.getByRole("dialog", { name: "Send the texts" });
  await expect(dialog).toContainText("owner@example.com");
  // Another day of the same week, whichever day it is today.
  const weekday = new Date(`${day(2)}T12:00:00Z`).getUTCDay();
  const to = weekday === 0 ? 1 : 3;
  await dialog.getByTestId("calendar-move-date").fill(day(to));
  await dialog.getByRole("button", { name: "Move the task" }).click();
  await expect(page.getByTestId("calendar-notice")).toContainText("Moved to");
  await expect(on(to)).toContainText(["Send the texts"]);
  expect((await stored("Send the texts"))[0]!.due).toBe(day(to));

  await on(2).click();
  await expect(page.getByText("This task is done, so it stays on its day.")).toBeVisible();
  await page.keyboard.press("Escape");

  await openWork(page, `/calendar?view=week&date=${day(2)}`);
  await expect(shown).toBeChecked();
  await expect(items).toHaveCount(2);

  await openWork(page, `/calendar?view=week&date=${day(-30)}`);
  await expect(items).toHaveText([/Acme\s*Missed\s*Late/]);

  await openWork(page, `/calendar?view=week&date=${day(2)}`);
  await on(to).filter({ hasText: "Send the texts" }).click();
  await page.getByRole("link", { name: "Open the task" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByLabel("Name", { exact: true })).toHaveValue("Send the texts");
});

test("Home has the next five tasks of the member, and a tick there finishes one in its project", async ({
  page,
}) => {
  await openWork(page, "/");
  const card = page.getByTestId("your-tasks");
  await expect(card).toHaveCount(0);

  const project = await seedProject("Acme", [
    ...[1, 2, 3, 4, 5].map((due) => ({ name: `Task ${due}`, due, mine: true as const })),
    { name: "Late one", due: -3, mine: true },
    { name: "Of nobody", due: -9 },
  ]);
  await openWork(page, "/");
  const names = () => card.getByRole("listitem").getByRole("link").allInnerTexts();
  await expect.poll(names).toEqual(["Late one", "Task 1", "Task 2", "Task 3", "Task 4"]);
  await expect(card).toContainText("3 days late");
  await expect(card.getByRole("link", { name: "1 more task in My tasks" })).toHaveAttribute("href", "/tasks");
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(await seriousViolations(page)).toEqual([]);

  await card.getByRole("checkbox", { name: "Done: Late one" }).click();
  await said(page, "Done: Late one");
  await expect.poll(names).toEqual(["Task 1", "Task 2", "Task 3", "Task 4", "Task 5"]);
  expect((await stored("Late one"))[0]).toMatchObject({ state: "Done", done: true });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(names).toContain("Late one");

  await card.getByRole("link", { name: "Task 2" }).click();
  await expect(panel(page).getByLabel("Name", { exact: true })).toHaveValue("Task 2");
  expect(page.url()).toContain(`task=${project.task("Task 2")}`);
});
