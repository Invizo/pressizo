import { expect, test, type Page } from "@playwright/test";
import { openInTheme, seriousViolations, THEMES } from "./axe";
import { withDb } from "./db";
import { cleanDocs, newDoc, openDoc, saved, text } from "./docs";
import {
  addView,
  cell,
  columnMenu,
  dayOf,
  grid,
  heads,
  names,
  openTable,
  rowOf,
  seedTable,
  STAGES,
} from "./tables";

// Task 3.4 to 3.7: a table on its page and in a text, its views, and a row as a doc.

test.beforeEach(cleanDocs);
test.afterAll(cleanDocs);

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 761;
const dialog = (page: Page) => page.getByRole("dialog");
const valuesOf = (id: string) =>
  withDb(async (sql) => (await sql`select "values" from docs where id = ${id}`)[0]!.values as object);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("a table is written with the keyboard alone", async ({ page }) => {
  test.skip(isPhone(page), "a phone has no arrow keys");
  const { id, rowId } = await seedTable("Events");
  await openTable(page, id);
  await rowOf(page, "Spring fair").getByRole("rowheader").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" 2027");
  await page.keyboard.press("Tab");
  // Out of a cell only the arrow keys go on, so Tab leads on through the page.
  await expect(cell(page, "Customer breakfast 2027", "Stage")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("don");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Customer breakfast 2027", "Stage")).toHaveText("Done");
  await expect(cell(page, "Customer breakfast 2027", "Stage")).toBeFocused();

  // A number that is none stays in the field, with the reason, and nothing is saved.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Customer breakfast 2027", "Cost").getByRole("alert")).toContainText(
    "This needs a number",
  );
  await page.keyboard.press("Escape");
  await expect(cell(page, "Customer breakfast 2027", "Cost")).toHaveText("180.5");
  await page.keyboard.type("200");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Webinar", "Cost")).toBeFocused();
  await expect(grid(page).getByLabel("Sum, Cost")).toHaveText("1,400");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(cell(page, "Webinar", "Paid").getByRole("checkbox")).toBeChecked();
  await page.keyboard.press("Backspace");
  await expect(cell(page, "Webinar", "Paid").getByRole("checkbox")).not.toBeChecked();

  // Rows one after the other, without leaving the keys.
  await rowOf(page, "Team day").getByRole("rowheader").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "New row" })).toBeFocused();
  await page.keyboard.press("Enter");
  for (const name of ["First", "Second", "Third"]) {
    await page.keyboard.type(name);
    if (name !== "Third") await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Tab");
  await expect(cell(page, "Third", "Stage")).toBeFocused();
  await expect
    .poll(() => names(page))
    .toEqual(["Spring fair", "Customer breakfast 2027", "Webinar", "Team day", "First", "Second", "Third"]);
  await page.reload();
  await expect
    .poll(() => names(page))
    .toEqual(["Spring fair", "Customer breakfast 2027", "Webinar", "Team day", "First", "Second", "Third"]);
  expect(await valuesOf(await rowId("Customer breakfast 2027"))).toMatchObject({
    stage00000: "done000000",
    cost000000: 200,
  });
});

test("a column is added, named, turned into another kind with a warning, and brought back", async ({
  page,
}) => {
  const { id } = await seedTable("Events");
  await openTable(page, id);
  await page.getByRole("button", { name: "Add a column" }).click();
  await page.getByRole("menuitem", { name: "Website" }).click();
  await expect(page.getByLabel("Name of the column")).toBeFocused();
  await page.keyboard.type("Page");
  await page.keyboard.press("Enter");
  await expect.poll(() => heads(page)).toContain("Page");
  await expect(page.getByRole("button", { name: "Column Page" })).toBeFocused();

  await columnMenu(page, "Notes", "Change the kind", "Number");
  await expect(dialog(page)).toContainText("1 of 1 value does not fit. That cell will be empty.");
  await dialog(page).getByRole("button", { name: "Change the kind" }).click();
  await expect(page.getByText('"Notes" changed to number', { exact: true })).toBeVisible();
  await expect(page.getByText("A quiet room")).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("A quiet room")).toBeVisible();

  await columnMenu(page, "Stage", "Choices…");
  await dialog(page).getByLabel("Choice 1").fill("Idea");
  await dialog(page).getByRole("button", { name: "Save choices" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(cell(page, "Customer breakfast", "Stage")).toHaveText("Idea");
  expect(await fits(page)).toBe(true);
});

test("a deleted column says which view used it, and a filter fills new rows", async ({ page }) => {
  const { id } = await seedTable("Events");
  await openTable(page, id);
  await columnMenu(page, "Stage", "Filter by it");
  await dialog(page).getByLabel("To do").check();
  await expect.poll(() => names(page)).toEqual(["Customer breakfast"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New row" }).click();
  await page.keyboard.type("Partner dinner");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Partner dinner", "Stage")).toHaveText("To do");

  await page.getByRole("button", { name: "Search in the table" }).click();
  await page.keyboard.type("zzz");
  await expect(page.getByText('No row has "zzz" in its name')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(() => names(page)).toEqual(["Customer breakfast", "Partner dinner"]);

  await columnMenu(page, "Stage", "Delete the column");
  await expect(
    page.getByText('The view "Table" used it and works without it now.', { exact: true }),
  ).toBeVisible();
  await expect.poll(() => names(page)).toHaveLength(5);
  await page.getByRole("button", { name: "Undo" }).click();
  // The column comes back with its values, and the view with its filter.
  await expect.poll(() => heads(page)).toContain("Stage");
  await expect.poll(() => names(page)).toEqual(["Customer breakfast", "Partner dinner"]);
  await expect(cell(page, "Customer breakfast", "Stage")).toHaveText("To do");
});

test("a row moves on the board by mouse and by its menu, and the table shows it", async ({ page }) => {
  const { id } = await seedTable("Events");
  await openTable(page, id);
  await addView(page, "Board");
  const group = (name: string) => page.getByRole("region", { name, exact: true });
  await expect(group("No stage")).toContainText("Team day");
  await expect(page).toHaveURL(/\?view=/);
  if (!isPhone(page)) {
    // A column that has to be scrolled in while the mouse is down already would take another card along.
    await group("In progress").scrollIntoViewIfNeeded();
    await group("To do")
      .getByRole("listitem")
      .filter({ hasText: "Customer breakfast" })
      .dragTo(group("In progress"));
    await expect(group("In progress")).toContainText("Customer breakfast");
    await expect(group("To do")).not.toContainText("Customer breakfast");
  }
  await page.getByRole("button", { name: "More for Team day" }).click();
  await page.getByRole("menuitem", { name: "Move to" }).click();
  await page.getByRole("menuitem", { name: "Done", exact: true }).click();
  await expect(group("Done")).toContainText("Team day");
  // Whoever moved it with the keyboard goes along with it.
  await expect(page.getByRole("button", { name: "More for Team day" })).toBeFocused();
  await group("Done").getByRole("button", { name: "New row in Done" }).click();
  await page.keyboard.type("Thank you mail");
  await page.keyboard.press("Enter");
  await expect(group("Done")).toContainText("Thank you mail");
  expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(cell(page, "Team day", "Stage")).toHaveText("Done");
  await expect(cell(page, "Thank you mail", "Stage")).toHaveText("Done");
});

test("a calendar has rows on their day, and those without one below", async ({ page }) => {
  const { id, rowId } = await seedTable("Events");
  await openTable(page, id);
  await addView(page, "Calendar");
  const day = (n: number | "none") => page.locator(`[data-day="${n === "none" ? "" : dayOf(n)}"]`);
  await expect(day(14)).toContainText("Spring fair");
  await expect(day("none")).toContainText("Team day");
  if (isPhone(page)) {
    // A list of days: one without a row is not there.
    await expect(day(15)).toBeHidden();
    const boxes = await Promise.all([day(14).boundingBox(), day(19).boundingBox()]);
    expect(boxes[0]!.x).toBe(boxes[1]!.x);
    expect(boxes[0]!.y).toBeLessThan(boxes[1]!.y);
  } else {
    await day(14).getByRole("button", { name: "Spring fair" }).dragTo(day(20));
    await expect(day(20)).toContainText("Spring fair");
    await expect
      .poll(async () => valuesOf(await rowId("Spring fair")))
      .toMatchObject({ day0000000: dayOf(20) });
  }
  // The same without a mouse: a row opens a panel with its day.
  await day("none").getByRole("button", { name: "Team day" }).click();
  await dialog(page).getByLabel("Date").fill(dayOf(19));
  await expect(day(19)).toContainText("Team day");
  expect(await fits(page)).toBe(true);
});

test("a board and a calendar ask for the column they need", async ({ page }) => {
  const { id } = await seedTable("Plain", { columns: [], rows: [{ title: "One" }] });
  await openTable(page, id);
  await addView(page, "Board");
  await expect(dialog(page)).toContainText("This table has no column with one choice or a person yet.");
  await dialog(page).getByRole("button", { name: "Add a status column" }).click();
  await expect(page.getByRole("region", { name: "No status" })).toContainText("One");
  await addView(page, "Calendar");
  await expect(dialog(page)).toContainText("This table has no column with dates yet.");
  await dialog(page).getByRole("button", { name: "Add a date column" }).click();
  await expect(page.locator('[data-day=""]')).toContainText("One");
});

test("a table stands in a text, goes with its block and comes back", async ({ page }) => {
  const doc = await newDoc(page, "Plan for spring");
  await page.keyboard.type("What we do.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/table");
  await expect(page.getByRole("option", { name: /^Table/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name of the table")).toBeFocused();
  await page.keyboard.type("Spring list");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "New row" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Book the hall");
  await page.keyboard.press("Enter");
  await expect.poll(() => names(page)).toEqual(["Book the hall"]);
  await saved(page);

  // The same table in another doc: what is written there is here too.
  await newDoc(page, "The other doc");
  await page.keyboard.type("/show");
  await expect(page.getByRole("option", { name: /^Show a table/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await dialog(page)
    .getByRole("button", { name: /^Spring list/ })
    .click();
  await expect.poll(() => names(page)).toEqual(["Book the hall"]);
  await saved(page);
  await page.getByRole("button", { name: "New row" }).click();
  await page.keyboard.type("Order flyers");
  await page.keyboard.press("Enter");
  await openDoc(page, doc);
  await expect.poll(() => names(page)).toEqual(["Book the hall", "Order flyers"]);
  if (isPhone(page)) return;

  // Escape leads out of the cells to the table as a whole, and Enter into it again.
  await rowOf(page, "Book the hall").getByRole("rowheader").focus();
  await page.keyboard.press("Escape");
  await expect(text(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rowOf(page, "Book the hall").getByRole("rowheader")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  await expect(page.getByText('"Spring list" is not in this doc any more', { exact: true })).toBeVisible();
  await expect(grid(page)).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => names(page)).toEqual(["Book the hall", "Order flyers"]);
});

test("a row is a doc with its values, and two people can change it at once", async ({ page, context }) => {
  const { id, rowId } = await seedTable("Events");
  const row = await rowId("Spring fair");
  await openTable(page, id);
  await page.getByRole("button", { name: "More for Spring fair" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Open" }).click();
  await page.waitForURL(`**/docs/${row}`);
  const value = (on: Page, name: string) => on.getByRole("button", { name: new RegExp(`^${name}: `) });
  await expect(value(page, "Stage")).toHaveAccessibleName("Stage: In progress");
  await text(page).click();
  await page.keyboard.type("What we take with us.");
  await saved(page);

  const other = await context.newPage();
  await openDoc(other, row);
  await other.waitForLoadState("networkidle");
  await value(page, "Cost").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("1500");
  await value(other, "Notes").click();
  await other.keyboard.type("Take flyers");
  await Promise.all([page.keyboard.press("Enter"), other.keyboard.press("Enter")]);
  for (const one of [page, other]) {
    await expect(value(one, "Cost")).toHaveAccessibleName("Cost: 1,500", { timeout: 20_000 });
    await expect(value(one, "Notes")).toHaveAccessibleName("Notes: Take flyers", { timeout: 20_000 });
  }
  await other.close();
  expect(await fits(page)).toBe(true);

  await page.getByRole("link", { name: "Events" }).last().click();
  await expect(rowOf(page, "Spring fair").getByText("There is something to read in it")).toBeAttached();
});

test("a row is linked to a row of another table, and both show it", async ({ page }) => {
  const deals = await seedTable("Deals", { columns: [], rows: [{ title: "New website" }] });
  const clients = await seedTable("Clients", {
    columns: [],
    rows: [{ title: "Bakery" }, { title: "Hotel" }],
  });
  await openTable(page, deals.id);
  await page.getByRole("button", { name: "Add a column" }).click();
  await page.getByRole("menuitem", { name: "Rows of another table" }).click();
  await dialog(page).getByRole("button", { name: "Clients" }).click();
  await expect(page.getByLabel("Name of the column")).toBeFocused();
  await page.keyboard.press("Enter");
  await rowOf(page, "New website").getByRole("gridcell").click();
  await expect(page.getByRole("option", { name: "Bakery" })).toBeVisible();
  if (isPhone(page)) await page.getByRole("option", { name: "Hotel" }).click();
  else {
    await page.keyboard.type("hot");
    await expect(page.getByRole("option", { name: "Bakery" })).toBeHidden();
    await page.keyboard.press("Enter");
  }
  await expect(rowOf(page, "New website").getByRole("link", { name: "Hotel" })).toBeVisible();
  await page.keyboard.press("Escape");
  await openTable(page, clients.id);
  await expect(rowOf(page, "Hotel").getByRole("link", { name: "New website" })).toBeVisible();
  await expect(rowOf(page, "Bakery").getByRole("link", { name: "New website" })).toHaveCount(0);
});

test("a post of the Studio stands in a cell with its state, and nobody types that in", async ({ page }) => {
  const clean = () =>
    withDb(async (sql) => {
      await sql`delete from posts where app_slug = 'e2e-tables'`;
      await sql`delete from apps where slug = 'e2e-tables'`;
    });
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values ('e2e-tables', 'Table App', true)`;
    await sql`insert into posts (app_slug, slug, title, date, body, status, author_name)
      values ('e2e-tables', 'fair-recap', 'What we saw at the fair', '2027-01-05', 'Text', 'hidden', 'Ana')`;
  });
  try {
    const { id } = await seedTable("Topics", {
      columns: [{ id: "post000000", kind: "post", name: "Post" }],
      rows: [{ title: "Fairs" }],
    });
    await openTable(page, id);
    const post = rowOf(page, "Fairs").getByRole("gridcell");
    await post.click();
    await page.getByRole("combobox").fill("at the fair");
    await page.getByRole("option", { name: /What we saw at the fair/ }).click();
    await expect(post.getByRole("link", { name: "What we saw at the fair" })).toBeVisible();
    await expect(post).toContainText("Draft");
    await withDb((sql) => sql`update posts set status = 'visible' where app_slug = 'e2e-tables'`);
    await page.reload();
    await expect(post).toContainText("Published");
  } finally {
    await clean();
  }
});

test("a locked table is only read", async ({ page }) => {
  const { id } = await seedTable("Events");
  await withDb((sql) => sql`update docs set locked_at = now() where id = ${id}`);
  await openTable(page, id);
  await expect(page.getByRole("button", { name: "New row" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a column" })).toHaveCount(0);
  await cell(page, "Spring fair", "Cost").click();
  await expect(cell(page, "Spring fair", "Cost").getByRole("textbox")).toHaveCount(0);
});

test("everything in a table and its views has 44 px for a finger", async ({ page }) => {
  test.skip(!isPhone(page), "a mouse needs less");
  const { id } = await seedTable("Events");
  await openTable(page, id);
  const small = () =>
    page
      .locator("main :is(button, [role=gridcell], [role=rowheader], label:has([type=checkbox]))")
      .evaluateAll((all) =>
        all.flatMap((one) => {
          const { width, height } = one.getBoundingClientRect();
          return width > 0 && height > 0 && height < 43.5
            ? [`${one.getAttribute("aria-label") ?? one.textContent} ${width}x${height}`]
            : [];
        }),
      );
  expect(await small()).toEqual([]);
  for (const kind of ["Board", "Calendar", "List"]) {
    await addView(page, kind);
    await expect(page.getByText("Spring fair").first()).toBeVisible();
    expect(await small(), kind).toEqual([]);
    expect(await fits(page), kind).toBe(true);
  }
  // The box of a list is small, and a press beside it ticks it.
  const box = page.getByRole("checkbox", { name: "Paid, Team day" });
  await box.scrollIntoViewIfNeeded();
  const { x, y } = (await box.boundingBox())!;
  await page.touchscreen.tap(x - 8, y + 24);
  await expect(box).toBeChecked();
});

for (const theme of THEMES)
  test(`a table, its views and a row have no serious accessibility problem, ${theme}`, async ({ page }) => {
    const { id, rowId } = await seedTable("Events");
    await openInTheme(page, `/docs/${id}`, theme);
    await expect(grid(page)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await cell(page, "Spring fair", "Stage").click();
    await expect(page.getByRole("option", { name: STAGES[0]!.name })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");
    for (const kind of ["Board", "Calendar", "List"]) {
      await addView(page, kind);
      await expect(page.getByRole("button", { name: kind, exact: true })).toHaveAttribute(
        "aria-current",
        "true",
      );
      await expect(page.getByText("Spring fair").first()).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    }
    await page.goto(`/docs/${await rowId("Spring fair")}`);
    await expect(page.getByRole("region", { name: "Values" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
