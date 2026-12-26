import { randomUUID } from "node:crypto";
import { readTimeZone } from "@studio/core/workspace/time-zone";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../testing/web-fixture";

type WithId = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

let fx: WebFixture;
let owner: SignedIn;
let admin: SignedIn;
let PUT: (request: Request) => Promise<Response>;
/** Everything that gives a post a time, with a body that asks for one. */
let scheduling: Record<string, { handler: WithId; body: object }>;

beforeAll(async () => {
  fx = await createWebFixture({ WORKSPACE_TIME_ZONE: "" });
  owner = await fx.signIn("owner");
  admin = await fx.signIn("admin");
  ({ PUT } = await import("./route"));
  const at = "2099-01-11T09:00";
  scheduling = {
    queue: { handler: (await import("../../social/posts/[id]/queue/route")).POST, body: { at } },
    "next free slot": {
      handler: (await import("../../social/posts/[id]/queue/route")).POST,
      body: { slot: "next" },
    },
    approve: { handler: (await import("../../social/posts/[id]/approve/route")).POST, body: { at } },
    reschedule: { handler: (await import("../../social/posts/[id]/reschedule/route")).POST, body: { at } },
    "calendar, social": {
      handler: (await import("../../calendar/social/[id]/move/route")).POST,
      body: { day: "2099-01-11" },
    },
    "calendar, blog": {
      handler: (await import("../../calendar/blog/[id]/move/route")).POST,
      body: { day: "2099-01-11" },
    },
    "blog post": {
      handler: (await import("../../posts/[id]/visibility/route")).POST,
      body: { action: "schedule", at },
    },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.temp.sql`delete from settings where key = ${"workspace.time_zone"}`;
});

const send = (who: SignedIn | null, timeZone: unknown) =>
  PUT(
    fx.request("/api/workspace/time-zone", who, {
      method: "PUT",
      body: JSON.stringify({ timeZone }),
    }),
  );
const now = (start?: string) => readTimeZone(fx.auth.db, start);

describe("the time zone of the workspace", () => {
  it("is nobody's guess: not chosen until an Owner chooses it", async () => {
    expect(await now()).toEqual({ zone: "UTC", chosen: false });
    expect((await send(owner, "Asia/Dhaka")).status).toBe(200);
    expect(await now()).toEqual({ zone: "Asia/Dhaka", chosen: true });
    const log = await fx.auth.temp
      .sql`select member_id, details from activity_log where action = ${"workspace.time_zone_changed"}`;
    expect(log.at(-1)).toMatchObject({ member_id: owner.memberId, details: { after: "Asia/Dhaka" } });
  });

  it("starts with the server's setting, and the choice in the Studio wins over it", async () => {
    expect(await now("Europe/Berlin")).toEqual({ zone: "Europe/Berlin", chosen: true });
    await send(owner, "Asia/Dhaka");
    expect(await now("Europe/Berlin")).toEqual({ zone: "Asia/Dhaka", chosen: true });
  });

  it.each(["Mars/Olympus", "+05:00", "", null, 5])("does not take %j", async (value) => {
    expect((await send(owner, value)).status).toBe(400);
    expect((await now()).chosen).toBe(false);
  });

  it("only an Owner may choose it", async () => {
    expect((await send(admin, "Asia/Dhaka")).status).toBe(403);
    expect((await send(null, "Asia/Dhaka")).status).toBe(401);
    expect((await now()).chosen).toBe(false);
  });

  it("until then nothing is given a time", async () => {
    const id = randomUUID();
    const run = async ({ handler, body }: { handler: WithId; body: object }) => {
      const request = fx.request("/x", owner, { method: "POST", body: JSON.stringify(body) });
      return (
        (await (await handler(request, { params: Promise.resolve({ id }) })).json()) as { error: string }
      ).error;
    };
    for (const [name, one] of Object.entries(scheduling))
      expect([name, await run(one)]).toEqual([name, "time_zone_not_chosen"]);
    await send(owner, "Asia/Dhaka");
    for (const [name, one] of Object.entries(scheduling))
      expect([name, await run(one)]).not.toEqual([name, "time_zone_not_chosen"]);
  });
});
