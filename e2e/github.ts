import { expect, type Page } from "@playwright/test";
import { REGISTRY_SITE } from "../packages/core/src/testing/site";
import type { withDb } from "./db";

type Sql = Parameters<Parameters<typeof withDb>[0]>[0];

/** The mock's installation as if an Owner had approved it, for specs that insert `repo_connection` themselves. */
export const approveMockInstallation = (sql: Sql) =>
  sql`insert into github_installations (installation_id, account_login, account_type, status, approved_at)
      values ('1001', 'example-org', 'Organization', 'approved', now())
      on conflict (installation_id) do update set status = 'approved', suspended_at = null`;

/** The setup of the mock's example-store, as an Owner would have saved it on Integrations. */
export const setUpMockSite = (sql: Sql) =>
  sql`insert into settings (key, value) values ('site.profile', ${sql.json(REGISTRY_SITE)})
      on conflict (key) do update set value = excluded.value`;

/** Connects the mock GitHub as the Owner, whose choice on GitHub approves the account. */
export async function connectAndApprove(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Connect with GitHub" }).click();
  await returnedApproved(page);
}

/** After an Owner's return from GitHub: the account is approved and its only repository is already chosen. */
export async function returnedApproved(page: Page): Promise<void> {
  await page.waitForURL(/\/integrations\?github=approved/);
  await expect(page.getByRole("heading", { name: "Choose the repository and branch" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect this repository" })).toBeEnabled();
}

/** Looks for accounts that already have the App. What it finds waits for an Owner's approval. */
export async function findAccounts(page: Page): Promise<void> {
  await page.goto("/integrations");
  await page.getByRole("link", { name: "Find accounts that already have the App" }).click();
  await page.waitForURL(/\/integrations\?github=added/);
}
