import { apps, websiteKeys } from "@studio/core/db/schema";
import { createWebsiteKey } from "@studio/core/website/keys";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { websiteText as t } from "../../../lib/website-text";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

/** The page reads the member from the request it renders for. */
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
beforeAll(async () => {
  fx = await createWebFixture();
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop", blogEnabled: true },
    { slug: "notes", name: "Notes", blogEnabled: true },
    { slug: "quiet", name: "Quiet corner", blogEnabled: false },
    { slug: "gone", name: "Gone app", blogEnabled: true, inSite: false, removedAt: new Date() },
  ]);
});
afterAll(() => fx.close());

/** Everything the server sends for the page: what is shown, and the data for the parts that run in the browser. */
async function sent(
  who: SignedIn,
  { chosen = "", app }: { chosen?: string; app?: string } = {},
): Promise<{ html: string; data: string }> {
  page.cookie = who.cookie;
  page.chosen = chosen;
  const { default: Page } = await import("../../(studio)/api-and-mcp/website/page");
  const { ToastProvider } = await import("@studio/ui");
  const tree = await Page({ searchParams: Promise.resolve(app === undefined ? {} : { app }) });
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

  describe("with one website chosen", () => {
    let owner: SignedIn;
    beforeAll(async () => {
      const { keyDeps } = await import("../../../lib/website-keys");
      await fx.auth.db.delete(websiteKeys);
      owner = await fx.signIn("owner");
      const made = await createWebsiteKey(
        keyDeps(),
        { memberId: owner.memberId, email: "owner@example.com", name: "Olga", ip: null },
        { name: "Winter shop", app: "shop", perMinute: 60, days: 90 },
      );
      if (!made.ok) throw new Error(made.message);
    });

    it("sends the keys of that website only, and says how many it leaves out", async () => {
      const shop = await sent(owner, { chosen: "shop" });
      expect(shop.html).toContain("Winter shop");
      expect(shop.html).toContain(t.onlyApp("Shop"));
      expect(shop.html).not.toContain(t.hiddenKeys(1));

      const notes = await sent(owner, { chosen: "notes" });
      expect(notes.html).toContain(t.emptyTitle);
      expect(notes.html).toContain(`${t.onlyApp("Notes")} ${t.hiddenKeys(1)}`);
      expect(notes.html).toContain("/api/content/v1/notes/posts");
      expect(notes.html).not.toContain("/api/content/v1/shop/");
      expect(notes.data).not.toContain("Winter shop");
    });

    it("lets the address win, and takes a name out of reach for no choice", async () => {
      expect((await sent(owner, { chosen: "notes", app: "shop" })).html).toContain("Winter shop");
      for (const app of ["gone", "made-up"]) {
        const { html } = await sent(owner, { app });
        expect(html).toContain("Winter shop");
        expect(html).not.toContain(t.showAllApps);
        expect(html).not.toContain(`/api/content/v1/${app}/`);
      }
    });

    it("says that the Blog of the website is off", async () => {
      const { html } = await sent(owner, { chosen: "quiet" });
      expect(html).toContain(t.blogOffTitle("Quiet corner"));
      expect(html).not.toContain(t.create + "<");
    });

    it("tells a member only whether that website is connected", async () => {
      const editor = await fx.signIn("editor");
      expect((await sent(editor, { chosen: "shop" })).html).toContain(t.memberTitle(true, "Shop"));
      const { html, data } = await sent(editor, { chosen: "notes" });
      expect(html).toContain(t.memberTitle(false, "Notes"));
      expect(html).not.toContain(t.hiddenKeys(1));
      expect(html + data).not.toContain("Winter shop");
      // A member of one app learns nothing about another one through the address.
      const limited = await sent(await fx.signIn("writer", ["notes"]), { app: "shop" });
      expect(limited.html + limited.data).not.toContain("Shop");
    });
  });
});
