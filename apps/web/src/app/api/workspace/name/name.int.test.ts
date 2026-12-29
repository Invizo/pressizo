import { readWorkspaceName } from "@studio/core/workspace/name";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../testing/web-fixture";

let fx: WebFixture;
let owner: SignedIn;
let admin: SignedIn;
let PUT: (request: Request) => Promise<Response>;

beforeAll(async () => {
  fx = await createWebFixture();
  owner = await fx.signIn("owner");
  admin = await fx.signIn("admin");
  ({ PUT } = await import("./route"));
});
afterAll(() => fx.close());

const send = (who: SignedIn | null, name: unknown) =>
  PUT(fx.request("/api/workspace/name", who, { method: "PUT", body: JSON.stringify({ name }) }));
const now = () => readWorkspaceName(fx.auth.db);

describe("the name of the company", () => {
  it("is empty until an Owner gives one, and can be taken away again", async () => {
    expect(await now()).toBe("");
    expect((await send(owner, "  Example   Agency ")).status).toBe(200);
    expect(await now()).toBe("Example Agency");
    const log = await fx.auth.temp
      .sql`select member_id, details from activity_log where action = ${"workspace.name_changed"}`;
    expect(log).toMatchObject([
      { member_id: owner.memberId, details: { before: null, after: "Example Agency" } },
    ]);
    await send(owner, "");
    expect(await now()).toBe("");
  });

  it.each([null, 5, "x".repeat(81)])("does not take %j", async (value) => {
    expect((await send(owner, value)).status).toBe(400);
  });

  it("only an Owner may give it", async () => {
    expect((await send(admin, "Example")).status).toBe(403);
    expect((await send(null, "Example")).status).toBe(401);
    expect(await now()).toBe("");
  });
});
