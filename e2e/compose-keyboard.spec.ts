import { expect, test, type Locator, type Page } from "@playwright/test";
import { withDb } from "./db";

/**
 * 15.4: the whole composer, from opening the page to a scheduled post, with the keyboard only. No click,
 * no fill, no check: every step is a key press, and the spoken (aria-live) messages are read back.
 */
async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_posts`;
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', false, true, true)`;
    const rows = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected'),
             ('linkedin', 'company_page', 'e2e-li', 'Gridora on LinkedIn', null, 'connected')
      returning id`;
    for (const r of rows)
      await sql`insert into social_account_apps (account_id, app_slug) values (${r.id}, 'e2e-gridora')`;
  });
});
test.afterAll(clean);

/** Presses Tab until the target has focus; fails if it is not reachable within a sensible number of presses. */
async function tabTo(page: Page, target: Locator, limit = 60) {
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Not reachable with the Tab key");
}

/** The focus indicator is visible: an outline or ring of real width on the focused element. */
async function expectFocusVisible(target: Locator) {
  const width = await target.evaluate((el) => {
    const s = getComputedStyle(el);
    const outline = s.outlineStyle !== "none" ? parseFloat(s.outlineWidth) : 0;
    return Math.max(outline, s.boxShadow !== "none" ? 1 : 0);
  });
  expect(width).toBeGreaterThan(0);
}

test("keyboard only, from opening the composer to a scheduled post", async ({ page }) => {
  await page.goto("/compose");
  await page.waitForLoadState("networkidle");
  const announcer = page.getByTestId("composer-announcer");

  // Accounts: Tab to each checkbox, Space to choose it.
  const x = page.getByRole("checkbox", { name: /Gridora on X/ });
  await tabTo(page, x);
  await expectFocusVisible(page.locator("label").filter({ has: x }));
  await page.keyboard.press("Space");
  await expect(x).toBeChecked();
  // A chip is a check box: the ring is drawn around the chip it belongs to.
  const li = page.getByRole("checkbox", { name: /Gridora on LinkedIn/ });
  await tabTo(page, li);
  await page.keyboard.press("Space");
  await expect(li).toBeChecked();

  // Text: 313 characters. The counter error is announced to a screen reader without moving focus.
  const text = page.getByLabel("Post text");
  await tabTo(page, text);
  await expectFocusVisible(text);
  await page.keyboard.insertText("a".repeat(313));
  await expect(page.getByTestId("counter-x")).toContainText("313 / 280");
  await expect(announcer).toContainText("X allows 280 characters. This is 313.", { timeout: 5000 });
  expect(await announcer.getAttribute("aria-live")).toBe("polite");
  await expect(text).toBeFocused();

  // Fix it with the keyboard: select all, type a shorter text. The announcer says the problems are gone.
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Release notes for 2.4 are up.");
  await expect(page.getByTestId("counter-x")).toContainText("29 / 280");
  await expect(announcer).not.toContainText("X allows 280 characters", { timeout: 5000 });
  await expect(announcer).not.toHaveText("");

  // The time: Enter opens the question, the arrow keys choose, and the date takes typed digits (day and month are the
  // same number, so the browser's field order does not matter).
  const when = page.getByTestId("when");
  await tabTo(page, when);
  await expectFocusVisible(when);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "When does it go out?" });
  await expect(dialog).toBeVisible();
  const slot = dialog.getByRole("radio", { name: /^Next free posting time/ });
  await tabTo(page, slot);
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("radio", { name: /^Pick a time/ })).toBeChecked();
  const at = dialog.getByLabel(/^Send at/);
  await at.evaluate((el: HTMLInputElement) => el.blur());
  await expect(dialog.getByRole("button", { name: "Later week" })).toBeVisible();
  await tabTo(page, dialog.getByRole("radio", { name: /^Pick a time/ }));
  await tabTo(page, at);
  await expectFocusVisible(at);
  await page.keyboard.type("05052028");
  // The year segment takes up to six digits, so move on to the hour with Tab.
  await page.keyboard.press("Tab");
  await page.keyboard.type("0900AM");
  await expect(at).toHaveValue("2028-05-05T09:00");
  // Escape closes the question and gives the focus back to its button.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(when).toBeFocused();
  await expect(when).toContainText("Fri 5 May, 09:00");

  const schedule = page.getByRole("button", { name: "Schedule post" });
  await tabTo(page, schedule);
  await expectFocusVisible(schedule);
  await page.keyboard.press("Enter");

  // Scheduled: the page moves to the status panel and says so, and the post is stored as queued for that time.
  await expect(page.getByText(/^Scheduled for /)).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("delivery-x")).toBeVisible();
  const rows = await withDb(
    (sql) => sql`select status, to_char(scheduled_at at time zone 'UTC', 'YYYY') as year from social_posts`,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.status).toBe("queued");
  expect(rows[0]!.year).toBe("2028");
});

test("sending what does not fit leads with the keyboard to the way out", async ({ page }) => {
  await page.goto("/compose");
  await page.waitForLoadState("networkidle");
  const x = page.getByRole("checkbox", { name: /Gridora on X/ });
  await tabTo(page, x);
  await page.keyboard.press("Space");
  const text = page.getByLabel("Post text");
  await tabTo(page, text);
  await page.keyboard.insertText("b".repeat(300));
  const send = page.getByRole("button", { name: "Schedule post" });
  await tabTo(page, send);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("composer-notice")).toHaveRole("alert");
  const cut = page.getByTestId("preview-x").getByRole("button", { name: "Cut to fit" });
  await expect(cut).toBeFocused();
  await expectFocusVisible(cut);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("counter-x")).toContainText("280 / 280");
  // The focus goes on in the text that was changed.
  await expect(page.getByLabel("X version")).toBeFocused();
  expect(
    await withDb((sql) => sql`select count(*)::int as n from social_posts where status <> 'draft'`),
  ).toEqual([{ n: 0 }]);
});
