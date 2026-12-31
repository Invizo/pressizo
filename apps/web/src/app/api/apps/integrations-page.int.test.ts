import { apps, settings } from "@studio/core/db/schema";
import { createWebsiteKey } from "@studio/core/website/keys";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { integrationsText as t } from "../../../lib/integrations-text";
import { websiteText } from "../../../lib/website-text";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

/** The page reads the member and the chosen app from the request it renders for. */
const page = vi.hoisted(() => ({ cookie: "", chosen: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: page.cookie }),
  cookies: async () => ({ get: () => (page.chosen ? { value: page.chosen } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

let fx: WebFixture;
let owner: SignedIn;
beforeAll(async () => {
  fx = await createWebFixture();
  owner = await fx.signIn("owner");
  await fx.auth.db.insert(settings).values({ key: "posts.storage", value: "studio" }).onConflictDoNothing();
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop", blogEnabled: true },
    { slug: "notes", name: "Notes", blogEnabled: true },
    { slug: "gone", name: "Gone app", blogEnabled: true, inSite: false, removedAt: new Date() },
  ]);
  const { keyDeps } = await import("../../../lib/website-keys");
  const made = await createWebsiteKey(
    keyDeps(),
    { memberId: owner.memberId, email: "owner@example.com", name: "Olga", ip: null },
    { name: "Winter shop", app: "shop", perMinute: 60, days: 90 },
  );
  if (!made.ok) throw new Error(made.message);
});
afterAll(() => fx.close());

async function cards(who: SignedIn, chosen = ""): Promise<string> {
  page.cookie = who.cookie;
  page.chosen = chosen;
  const { default: Page } = await import("../../(studio)/integrations/page");
  const { ToastProvider } = await import("@studio/ui");
  const tree = await Page({ searchParams: Promise.resolve({}) });
  const html = renderToStaticMarkup(createElement(ToastProvider, null, tree));
  return html.slice(html.indexOf('id="apps-heading"'));
}

it("shows every app with its own website while none is chosen", async () => {
  const html = await cards(owner);
  expect(html).toContain(websiteText.manageLabel("Shop"));
  expect(html).toContain(websiteText.connectLabel("Notes"));
  expect(html).not.toContain("Gone app");
  expect(html).not.toContain(websiteText.showAllApps);
});

it("shows the chosen app alone, and how many others there are", async () => {
  const html = await cards(owner, "notes");
  expect(html).toContain(websiteText.connectLabel("Notes"));
  expect(html).toContain(`${t.onlyApp("Notes")} ${t.hiddenApps(1)}`);
  expect(html).not.toContain("Shop");
});

it("shows every app when the chosen one is gone", async () => {
  const html = await cards(owner, "gone");
  for (const name of ["Shop", "Notes"]) expect(html).toContain(name);
});

it("counts only the apps a member can reach, and leaves keys to an Owner", async () => {
  const admin = await fx.signIn("admin", ["shop"]);
  const html = await cards(admin, "notes");
  expect(html).toContain("Shop");
  expect(html).not.toContain("Notes");
  expect(html).toContain(websiteText.ownerConnects);
  expect(html).not.toContain(websiteText.manageLabel("Shop"));
});
