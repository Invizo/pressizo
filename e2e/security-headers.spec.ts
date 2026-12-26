import { expect, test } from "@playwright/test";

// Runs against a production build (`next start`). Set E2E_TRUST_PROXY=1 when the server runs with TRUST_PROXY=true.
test.use({ storageState: { cookies: [], origins: [] } });

const behindProxy = process.env.E2E_TRUST_PROXY === "1";

test("every page and API answer carries the security headers", async ({ request }) => {
  for (const path of ["/sign-in", "/api/health/live", "/api/does-not-exist"]) {
    const res = await request.get(path);
    const h = res.headers();
    expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], path).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(h["content-security-policy"], path).not.toContain("unsafe-eval");
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"], path).toContain("camera=()");
    if (behindProxy) expect(h["strict-transport-security"], path).toContain("max-age=");
    else expect(h["strict-transport-security"], path).toBeUndefined();
    expect(h["x-powered-by"], path).toBeUndefined();
    expect(h["x-request-id"], path).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
  }
});

test("each response gets a different nonce", async ({ request }) => {
  const nonce = async () =>
    /'nonce-([^']+)'/.exec((await request.get("/sign-in")).headers()["content-security-policy"]!)![1];
  expect(await nonce()).not.toBe(await nonce());
});

test("the page still runs under the policy: no violations, theme script and hydration work", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (/content security policy|refused to/i.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("/sign-in");
  await expect(page.locator("html")).toHaveAttribute("data-theme", /light|dark/);
  await page.getByLabel("Email address").fill("you@example.com");
  await expect(page.getByLabel("Email address")).toHaveValue("you@example.com");
  expect(problems).toEqual([]);
});
