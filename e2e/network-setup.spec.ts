import { expect, test } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { settleCredentialCache, withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

const MOCK = process.env.E2E_SETUP_MOCK_URL ?? process.env.E2E_ACCOUNTS_MOCK_URL;
// The save-and-connect story needs a stack where the X client values are NOT in the environment: it runs in the
// setup-stack projects, against the web app that has no GITHUB_APP_* or social client values (compose.test.yaml `web-setup`).
const SETUP_STACK = process.env.E2E_NETWORK_SETUP === "1";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from connection_credentials where "group" in ('x', 'linkedin', 'meta', 'threads', 'google')`;
    await sql`delete from social_account_apps`;
    await sql`delete from pending_connections`;
    await sql`delete from oauth_states`;
    await sql`delete from social_accounts`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

test.beforeEach(async () => {
  await clean();
  await settleCredentialCache();
  await withDb(
    (sql) => sql`
      insert into apps (slug, name, blog_enabled, social_enabled, in_site)
      values ('e2e-gridora', 'Gridora', false, true, true)`,
  );
});
test.afterAll(clean);

test("the Owner sees the setup guide with the exact callback address and a copy button", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.goto("/accounts");
  await page.getByRole("button", { name: /^(Set up LinkedIn|Change LinkedIn setup)$/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Register the callback address" }).click();
  await expect(dialog.getByTestId("callback-linkedin")).toHaveText(/\/api\/accounts\/callback\/linkedin$/);
  await expect(dialog.getByRole("link", { name: /Open LinkedIn developer portal/ })).toHaveAttribute(
    "href",
    "https://www.linkedin.com/developers/apps",
  );
  await expect(dialog.getByText("App review", { exact: true })).toBeVisible();
  const copy = dialog.getByRole("button", { name: "Copy LinkedIn callback address" });
  await copy.click();
  await expect(copy).toHaveText("Copied");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Meta shows one app for Facebook and Instagram with both callback addresses", async ({ page }) => {
  await page.goto("/accounts");
  await page.getByRole("button", { name: /^(Set up both,|Change) Facebook/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Facebook Pages" }).check();
  await dialog.getByRole("button", { name: "Register the callback addresses" }).click();
  await expect(dialog.getByTestId("callback-facebook")).toHaveText(/\/callback\/facebook$/);
  await expect(dialog.getByTestId("callback-instagram")).toHaveText(/\/callback\/instagram$/);
  const extra = dialog.getByRole("button", { name: /^Set up the Instagram use case/ });
  await expect(extra).toHaveCount(0);
  await dialog.getByRole("radio", { name: "Facebook and Instagram" }).check();
  await expect(extra).toHaveAttribute("aria-expanded", "true");
  await dialog.getByRole("radio", { name: "Facebook Pages" }).check();
  await expect(extra).toHaveCount(0);
});

test("every popup fits, passes the accessibility check and hides nothing, in both themes", async ({
  page,
}, info) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/accounts", theme);
    for (const id of ["X", "LinkedIn", "Facebook", "YouTube"]) {
      await page.getByRole("button", { name: new RegExp(`^(Set up|Set up both,|Change) ${id}\\b`) }).click();
      const dialog = page.getByRole("dialog");
      const steps = dialog.getByRole("list", { name: "Setup steps" }).locator("h3 button");
      for (let i = 0; i < (await steps.count()); i++) {
        const step = steps.nth(i);
        if ((await step.getAttribute("aria-expanded")) === "false") await step.click();
        const wide = await dialog.evaluate((el) =>
          [el, ...el.querySelectorAll("*")]
            .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible")
            .filter((e) => !e.classList.contains("sr-only"))
            .map((e) => e.outerHTML.slice(0, 120)),
        );
        expect(wide, `${id} step ${i + 1}`).toEqual([]);
        const shots = process.env.E2E_SHOTS;
        if (shots)
          await page.screenshot({ path: `${shots}/${info.project.name}-${theme}-${id}-${i + 1}.png` });
      }
      expect(await seriousViolations(page), `${id} ${theme}`).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  }
});

test("Bluesky and Threads are not offered, on Accounts or in the Calendar filter", async ({ page }) => {
  await page.goto("/accounts");
  await expect(page.getByTestId("network-name")).toHaveText([
    "X",
    "LinkedIn",
    "Facebook",
    "Instagram",
    "YouTube",
  ]);
  await page.goto("/calendar");
  const options = page.getByLabel("Network:").locator("option");
  await expect(options.filter({ hasText: "LinkedIn" })).toHaveCount(1);
  await expect(options.filter({ hasText: /Bluesky|Threads/ })).toHaveCount(0);
});

test("the list fits its page and passes the accessibility check, in both themes", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/accounts", theme);
    expect(await seriousViolations(page)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test.describe("save the values in the page, then connect", () => {
  test.skip(
    !SETUP_STACK || !MOCK,
    "needs E2E_NETWORK_SETUP=1, a stack without X values in the environment, and E2E_ACCOUNTS_MOCK_URL",
  );

  test("the steps work with the keyboard alone, and stay ticked when the popup is opened again", async ({
    page,
  }) => {
    await page.goto("/accounts");
    const row = page.getByTestId("network-x");
    const setup = row.getByRole("button", { name: /^(Set up|Continue setup of) X$/ });
    await setup.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Done, next step" }).focus();
    await page.keyboard.press("Enter");
    const second = dialog.getByRole("button", { name: "Set up user authentication" });
    await expect(second).toBeFocused();
    await expect(second).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Space");
    await expect(second).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(setup).toBeFocused();
    await expect(setup).toHaveText("Continue setup");
    await expect(row.getByText(/^1 of \d steps done$/)).toBeVisible();
    await page.reload();
    await expect(row.getByText(/^1 of \d steps done$/)).toBeVisible();
    await setup.click();
    await expect(dialog.getByRole("button", { name: "Create an app (done)" })).toBeVisible();
  });

  test("an Owner sets up X and connects it against the mock, with no environment change", async ({
    page,
  }) => {
    await mockControl(MOCK!).reset();
    await page.goto("/accounts");
    const card = page.getByTestId("network-x");
    await expect(card.getByText("Set up needed")).toBeVisible();
    await expect(card.getByRole("button", { name: "Connect X" })).toHaveCount(0);
    await card.getByRole("button", { name: "Set up X" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Paste the two values" }).click();
    await dialog.getByLabel("Client ID").fill("x-client-id-test");
    await dialog.getByRole("button", { name: "Save setup" }).click();
    await expect(dialog.getByText(/Enter the Client secret/)).toBeVisible();
    await dialog.getByLabel("Client secret").fill("x-client-secret-test-value");
    await dialog.getByRole("button", { name: "Save setup" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Connect X" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("x-client-secret-test-value");

    await page.getByRole("button", { name: "Change X setup" }).click();
    await expect(page.getByRole("dialog").getByLabel("Client secret")).toHaveAttribute(
      "placeholder",
      /Saved/,
    );
    await expect(page.getByRole("dialog").getByLabel("Client secret")).toHaveValue("");
    // Escape closes the dialog; while it is open the page behind it is hidden from the accessibility tree, so wait
    // for it to be gone before looking for the row's buttons again.
    await expect(async () => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 1500 });
    }).toPass({ timeout: 15_000 });

    await card.getByRole("button", { name: "Connect X" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Continue to X" }).click();
    await page.waitForURL(/\/accounts\?pending=/);
    const panel = page.getByTestId("pending-panel");
    await panel.getByRole("checkbox", { name: /posts for Gridora$/ }).check();
    await panel.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page.getByTestId("account-row")).toHaveCount(1);
    await expect(page.getByTestId("account-status")).toHaveText("Connected");
  });
});
