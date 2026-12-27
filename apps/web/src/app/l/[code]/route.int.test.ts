import { clicksOf } from "@studio/core/links/short-links";
import { shortLinks, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, type WebFixture } from "../../../testing/web-fixture";

const TARGET = "https://example.com/guide?from=studio#part-2";
const PERSON = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
let fx: WebFixture;
let route: typeof import("./route");
let deliveryId: string;

beforeAll(async () => {
  fx = await createWebFixture();
  route = await import("./route");
  const { db } = fx.auth;
  const [account] = await db
    .insert(socialAccounts)
    .values({ network: "x", targetKind: "profile", externalId: "1", name: "Example" })
    .returning();
  const [post] = await db.insert(socialPosts).values({ mainText: "Read this" }).returning();
  const [delivery] = await db
    .insert(socialDeliveries)
    .values({ socialPostId: post!.id, accountId: account!.id })
    .returning();
  deliveryId = delivery!.id;
  await db.insert(shortLinks).values({ code: "abcdefg", target: TARGET, deliveryId });
});
afterAll(() => fx.close());

const ask = (method: "GET" | "HEAD", code: string, agent: string | null) =>
  route[method](
    new Request(`https://studio.example.com/l/${code}`, agent ? { headers: { "user-agent": agent } } : {}),
    {
      params: Promise.resolve({ code }),
    },
  );
const clicks = async () => (await clicksOf(fx.auth.db, [deliveryId])).get(deliveryId);

describe("opening a short link", () => {
  it("leads a signed-out reader to the address and counts the click", async () => {
    const answer = await ask("GET", "abcdefg", PERSON);
    expect(answer.status).toBe(302);
    expect(answer.headers.get("location")).toBe(TARGET);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await clicks()).toBe(1);
  });

  it("leads programs there too, without counting them", async () => {
    const before = await clicks();
    for (const agent of ["Twitterbot/1.0", "facebookexternalhit/1.1", "LinkedInBot/1.0", null])
      expect((await ask("GET", "abcdefg", agent)).headers.get("location")).toBe(TARGET);
    const head = await ask("HEAD", "abcdefg", PERSON);
    expect([head.status, head.headers.get("location")]).toEqual([302, TARGET]);
    expect(await clicks()).toBe(before);
  });

  it("does not know other codes, whatever they contain", async () => {
    for (const code of ["zzzzzzz", "abc", "https://example.org", "' or 1=1"]) {
      const answer = await ask("GET", code, PERSON);
      expect(answer.status).toBe(404);
      expect(answer.headers.get("location")).toBeNull();
    }
  });
});
