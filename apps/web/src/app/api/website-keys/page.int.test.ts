import { apps } from "@studio/core/db/schema";
import { createWebsiteKey } from "@studio/core/website/keys";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { websiteText as t } from "../../../lib/website-text";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

/** The page reads the member from the request it renders for. */
const page = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: page.cookie }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

let fx: WebFixture;
beforeAll(async () => {
  fx = await createWebFixture();
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop", blogEnabled: true },
    { slug: "gone", name: "Gone app", blogEnabled: true, removedAt: new Date() },
  ]);
});
afterAll(() => fx.close());

/** Everything the server sends for the page: what is shown, and the data for the parts that run in the browser. */
async function sent(who: SignedIn): Promise<{ html: string; data: string }> {
  page.cookie = who.cookie;
  const { default: Page } = await import("../../(studio)/api-and-mcp/website/page");
  const { ToastProvider } = await import("@studio/ui");
  const tree = await Page();
  return { html: renderToStaticMarkup(createElement(ToastProvider, null, tree)), data: JSON.stringify(tree) };
}

describe("what the page Your website sends to each role", () => {
  it("gives an Owner the keys, and everybody else the guide without a trace of them", async () => {
    const owner = await fx.signIn("owner");
    const { keyDeps } = await import("../../../lib/website-keys");
    const made = await createWebsiteKey(
      keyDeps(),
      { memberId: owner.memberId, email: "owner@example.com", name: "Olga", ip: null },
      { name: "Winter shop", app: "shop", perMinute: 60, days: 90 },
    );
    if (!made.ok) throw new Error(made.message);
    const lastFour = made.key.slice(-4);

    const forOwner = await sent(owner);
    expect(forOwner.html).toContain("Winter shop");
    expect(forOwner.html).toContain(`key ends in ${lastFour}`);
    expect(forOwner.html).not.toContain("Gone app");
    expect(forOwner.data).not.toContain(made.key);

    for (const role of ["admin", "editor", "writer", "viewer"] as const) {
      const { html, data } = await sent(await fx.signIn(role));
      expect(html).toContain(t.memberTitle(true));
      expect(html).toContain(t.guideTitle);
      for (const secret of ["Winter shop", lastFour, made.id, "60 a minute"]) {
        expect([role, secret, html.includes(secret)]).toEqual([role, secret, false]);
        expect([role, secret, data.includes(secret)]).toEqual([role, secret, false]);
      }
    }
  });
});
