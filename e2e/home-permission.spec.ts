import { expect, test } from "@playwright/test";
import { withDb } from "./db";

const ROLE = "E2E Drafter";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from roles where name = ${ROLE}`;
  });
}
test.beforeEach(async () => {
  await clean();
  await withDb(
    (sql) =>
      sql`insert into roles (name, permissions) values (${ROLE}, ${["blog.view", "blog.write", "social.draft"]})`,
  );
});
test.afterAll(clean);

test("a custom role without View analytics sees the attention list and its own items, and no analytics areas", async ({
  page,
}) => {
  await page.goto("/team/roles");
  const role = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: ROLE }) });
  await role.getByRole("button", { name: `Preview as ${ROLE}` }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator("[data-preview-banner]")).toContainText(`Previewing as ${ROLE}`);
  await expect(page.getByRole("heading", { name: "Needs your attention" })).toBeVisible();
  await expect(page.getByTestId("own-items")).toBeVisible();
  for (const name of ["Publishing", "Posts published", "Engagement", "Audience growth", "Blog traffic"])
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  await expect(page.getByTestId("analytics")).toHaveCount(0);
  // The period filter is not offered either, and asking for it by address changes nothing.
  await expect(page.getByRole("navigation", { name: "Period" })).toHaveCount(0);
  await page.goto("/?days=90");
  await expect(page.getByTestId("analytics")).toHaveCount(0);
  await page.locator("[data-preview-banner]").getByRole("button", { name: "Exit preview" }).click();
  await page.waitForURL((url) => url.pathname === "/team/roles");
});
