import { createRequire } from "node:module";
import { expect, type Page } from "@playwright/test";

// 127.0.0.1, not localhost: another mail tool on this machine may hold the IPv6 side of port 8025.
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://studio:studio@localhost:5432/studio";

export const OWNER = "owner@example.com";

/** Removes mail for one address, so the next code read is the one just requested. */
export async function clearMail(address: string): Promise<void> {
  await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`, { method: "DELETE" });
}

/** Reads the newest 6-digit code mailed to an address through Mailpit's API. */
export async function readCode(
  address: string,
  timeoutMs = 15_000,
  subject = "sign-in code",
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = (await (
      await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address} subject:"${subject}"`)}`,
      )
    ).json()) as { messages?: { ID: string }[] };
    const id = list.messages?.[0]?.ID;
    if (id) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Text: string };
      const code = message.Text.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No "${subject}" reached Mailpit for ${address}`);
}

/** The code limits are per hour, so repeated runs would hit them: this clears the counters (test database only). */
export async function resetSignInLimits(): Promise<void> {
  const require = createRequire(new URL("../packages/core/package.json", import.meta.url));
  const loaded = require("postgres") as {
    default?: typeof import("postgres").default;
  } & typeof import("postgres").default;
  const postgres = loaded.default ?? loaded;
  const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await sql`delete from sign_in_attempts`;
    await sql`delete from sign_in_lockouts`;
    await sql`delete from rate_limit_counters
              where bucket in ('password-ip', 'password-entry', 'register-ip', 'register-all', 'verify-code-ip')`;
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/** Signs a member in through the real screens. */
export async function signInThroughUi(page: Page, address = OWNER): Promise<void> {
  await clearMail(address);
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(address);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = await readCode(address);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator("h1")).toBeVisible();
}

/** The newest mail to an address whose subject contains a phrase, read through Mailpit's API. */
export async function readMail(address: string, subject: string, timeoutMs = 15_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = (await (
      await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address} subject:"${subject}"`)}`,
      )
    ).json()) as { messages?: { ID: string }[] };
    const id = list.messages?.[0]?.ID;
    if (id) return ((await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Text: string }).Text;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No mail "${subject}" reached Mailpit for ${address}`);
}
