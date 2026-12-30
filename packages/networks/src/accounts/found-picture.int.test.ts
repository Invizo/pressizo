import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pendingConnections, socialAccounts } from "@studio/core/db/schema";
import { MOCK_PICTURE } from "../../../../tools/mock-servers/src/ai/picture";
import { accountPicture, foundPicture, PICTURE_LIMIT } from "./found-picture";
import { createAccountsFixture, type AccountsFixture } from "./testing";
import type { Target } from "./types";

let fx: AccountsFixture;
const photo = Buffer.from(MOCK_PICTURE, "base64");
beforeAll(async () => {
  fx = await createAccountsFixture();
});
afterAll(() => fx.close());
beforeEach(() => fx.auth.db.delete(pendingConnections));

const ADDRESS = "https://scontent.xx.fbcdn.net/v/page.jpg?oh=1";

async function found(pictureUrl: string | null): Promise<string> {
  const target: Target = {
    externalId: "1",
    kind: "page",
    name: "Example",
    handle: null,
    pictureUrl,
    scopes: [],
    credentials: { accessToken: "page-token" },
  };
  const [row] = await fx.auth.db
    .insert(pendingConnections)
    .values({
      network: "facebook",
      ...fx.ownerSession,
      targetsEnc: fx.deps.box.encryptJson([target]),
      expiresAt: new Date(fx.auth.clock.now.getTime() + 60_000),
    })
    .returning({ id: pendingConnections.id });
  return row!.id;
}

const answering = (...answers: Response[]) =>
  vi.fn<typeof fetch>(async () => answers.shift() ?? new Response(null, { status: 500 }));
const image = () => new Response(new Uint8Array(photo), { headers: { "content-type": "image/png" } });
const to = (location: string) => new Response(null, { status: 302, headers: { location } });
const read = (id: string, fetch: typeof globalThis.fetch, who = fx.ownerSession, externalId = "1") =>
  foundPicture({ ...fx.deps, fetch }, id, who, externalId);

describe("the picture of a found account", () => {
  it("is fetched by the Studio without the account's access and made small", async () => {
    const fetch = answering(image());
    const bytes = await read(await found(ADDRESS), fetch);
    expect(bytes!.toString("latin1", 8, 16)).toBe("WEBPVP8 ");
    expect([bytes!.readUInt16LE(26), bytes!.readUInt16LE(28)]).toEqual([96, 96]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe(ADDRESS);
    expect(JSON.stringify(init)).not.toContain("page-token");
  });

  it("belongs to the browser session that signed in", async () => {
    const fetch = answering(image());
    const id = await found(ADDRESS);
    expect(await read(id, fetch, { ...fx.ownerSession, sessionId: crypto.randomUUID() })).toBeNull();
    expect(await read(id, fetch, fx.ownerSession, "2")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    null,
    "http://scontent.xx.fbcdn.net/a.jpg",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/a.jpg",
    "https://fbcdn.net.example.com/a.jpg",
    "https://notfbcdn.net/a.jpg",
    "https://scontent.xx.fbcdn.net:8443/a.jpg",
    "not an address",
  ])("is never asked for at %s", async (address) => {
    const fetch = answering(image());
    expect(await read(await found(address), fetch)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("follows the network to another of its own hosts, and nowhere else", async () => {
    const lookaside = "https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=1";
    expect(await read(await found(lookaside), answering(to(ADDRESS), image()))).not.toBeNull();
    const away = answering(to("https://127.0.0.1/admin"), image());
    expect(await read(await found(lookaside), away)).toBeNull();
    expect(away).toHaveBeenCalledTimes(1);
  });

  it("is left out when it is too large, no picture, refused or unreachable", async () => {
    const id = await found(ADDRESS);
    const large = new Response(new Uint8Array(PICTURE_LIMIT + 1));
    const svg = new Response('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    for (const answer of [large, svg, new Response("hello"), new Response(null, { status: 403 })])
      expect(await read(id, answering(answer))).toBeNull();
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await read(id, down)).toBeNull();
  });
});

describe("the picture of a connected account", () => {
  it("is for members who may see the account, and only from a network's own host", async () => {
    const add = async (externalId: string, pictureUrl: string, company = true) => {
      const [row] = await fx.auth.db
        .insert(socialAccounts)
        .values({
          network: "facebook",
          targetKind: "page",
          externalId,
          name: "Example",
          pictureUrl,
          company,
        })
        .returning({ id: socialAccounts.id });
      return row!.id;
    };
    const id = await add("picture-1", ADDRESS);
    const elsewhere = await add("picture-2", "https://169.254.169.254/latest/meta-data");
    const fetch = answering(image(), image());
    const deps = { ...fx.deps, fetch };
    // Neither linked to an app of this member nor to the whole company, so it does not exist for them.
    const others = await add("picture-3", ADDRESS, false);
    expect(await accountPicture(deps, ["gridora"], others)).toBeNull();
    expect(await accountPicture(deps, null, elsewhere)).toBeNull();
    expect(await accountPicture(deps, null, crypto.randomUUID())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect((await accountPicture(deps, null, id))!.toString("latin1", 8, 16)).toBe("WEBPVP8 ");
    expect(await accountPicture(deps, ["gridora"], id)).not.toBeNull();
  });
});
