import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Transform } from "@tiptap/pm/transform";
import { docSchema } from "@studio/core/docs/schema";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../testing/web-fixture";

let fx: WebFixture;
let owner: SignedIn;
let writer: SignedIn;
let viewer: SignedIn;

/** Finds the file of a route and calls it, as Next does. */
async function call(who: SignedIn | null, method: string, path: string, body?: unknown) {
  const params: Record<string, string> = {};
  const folder = path
    .split("?")[0]!
    .split("/")
    .map((part, i, all) => {
      if (!/^[0-9a-f-]{36}$/.test(part)) return part;
      const name = i === 0 ? "id" : all[1] === "comments" ? "commentId" : "versionId";
      params[name] = part;
      return `[${name}]`;
    })
    .join("/");
  const route = (await ROUTES[folder]!()) as Record<
    string,
    (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
  >;
  const res = await route[method]!(
    fx.request(`/api/marketing/docs/${path}`, who, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: res.status, data: (await res.json()) as Record<string, unknown> & { id: string } };
}
const ROUTES: Record<string, () => Promise<unknown>> = {
  "": () => import("./route"),
  "[id]": () => import("./[id]/route"),
  "[id]/steps": () => import("./[id]/steps/route"),
  "[id]/lock": () => import("./[id]/lock/route"),
  "[id]/names": () => import("./[id]/names/route"),
  "[id]/comments": () => import("./[id]/comments/route"),
  "[id]/comments/[commentId]": () => import("./[id]/comments/[commentId]/route"),
  "[id]/table": () => import("./[id]/table/route"),
  "[id]/table/rows": () => import("./[id]/table/rows/route"),
  "[id]/table/stamp": () => import("./[id]/table/stamp/route"),
  "[id]/values": () => import("./[id]/values/route"),
  "[id]/links": () => import("./[id]/links/route"),
  "[id]/versions": () => import("./[id]/versions/route"),
};

beforeAll(async () => {
  fx = await createWebFixture();
  owner = await fx.signIn("owner");
  writer = await fx.signIn("writer");
  viewer = await fx.signIn("viewer");
});
afterAll(() => fx.close());

const typed = (
  at: number,
  text: string,
  before: unknown = { type: "doc", content: [{ type: "paragraph" }] },
) => {
  const tr = new Transform(docSchema().nodeFromJSON(before));
  tr.insert(at, docSchema().text(text));
  return tr.steps.map((s) => s.toJSON() as unknown);
};

describe("docs over HTTP", () => {
  it("makes a doc, takes steps and tells who is behind", async () => {
    const { data } = await call(writer, "POST", "", { title: "Plan" });
    const step = (client: string, text: string) =>
      call(writer, "POST", `${data.id}/steps`, { version: 0, steps: typed(1, text), client });
    expect(await step("pageone1", "Hello")).toMatchObject({ status: 200, data: { version: 1 } });
    const late = await step("pagetwo2", "Late");
    expect(late).toMatchObject({ status: 409, data: { error: "behind", version: 1 } });
    // The number of a page is known to nobody else, or they could write as that page.
    const [first] = late.data.steps as { client: string }[];
    expect(first!.client).toMatch(/^[0-9a-f]{16}$/);
    const news = await call(owner, "GET", `${data.id}/steps?since=0&client=pagethree&anchor=2&head=2`);
    expect(news).toMatchObject({ status: 200, data: { version: 1, title: "Plan", others: [] } });
    expect((await call(writer, "GET", `${data.id}/steps?since=1`)).data.others).toMatchObject([
      { client: expect.not.stringMatching("pagethree") as string, anchor: 2 },
    ]);
  });

  it("takes a step that is much longer than the usual body", async () => {
    const { data } = await call(writer, "POST", "", {});
    const steps = typed(1, "word ".repeat(40_000));
    expect(
      await call(writer, "POST", `${data.id}/steps`, { version: 0, steps, client: "pageone1" }),
    ).toMatchObject({
      status: 200,
    });
  });

  it("answers like a missing doc for one that somebody keeps for themselves, everywhere", async () => {
    const { data } = await call(writer, "POST", "", { title: "Mine", privateToMe: true });
    const calls: [string, string, unknown?][] = [
      ["GET", data.id],
      ["PATCH", data.id, { title: "x" }],
      ["DELETE", data.id],
      ["GET", `${data.id}/steps`],
      ["GET", `${data.id}/names`],
      ["GET", `${data.id}/comments`],
      ["GET", `${data.id}/versions`],
      ["POST", `${data.id}/lock`, { on: true }],
    ];
    for (const [method, path, body] of calls)
      expect((await call(owner, method, path, body)).status, `${method} ${path}`).toBe(404);
    const { data: list } = await call(owner, "GET", "");
    expect(JSON.stringify(list)).not.toContain("Mine");
  });

  it("needs the permission, and locking one of its own", async () => {
    expect((await call(viewer, "GET", "")).status).toBe(403);
    expect((await call(null, "GET", "")).status).toBe(401);
    const { data } = await call(writer, "POST", "", { title: "Rules" });
    expect((await call(writer, "POST", `${data.id}/lock`, { on: true })).status).toBe(403);
    expect((await call(owner, "POST", `${data.id}/lock`, { on: true })).status).toBe(200);
    expect(await call(writer, "PATCH", data.id, { title: "x" })).toMatchObject({
      status: 409,
      data: { error: "locked" },
    });
    const { data: comment } = await call(writer, "POST", `${data.id}/comments`, { text: "A question" });
    const settle = await call(owner, "PATCH", `${data.id}/comments/${comment.id}`, { settled: true });
    expect(settle.status).toBe(200);
  });

  it("makes a table, changes it and answers with the rows of a view", async () => {
    const { data } = await call(writer, "POST", "", { title: "Events", table: true });
    const table = (body: object) => call(writer, "POST", `${data.id}/table`, body);
    expect(await table({ do: "forget" })).toMatchObject({ status: 400, data: { error: "unknown" } });
    const { made: cost } = (await table({ do: "add_column", kind: "number", name: "Cost" })).data;
    const { made: board } = (await table({ do: "add_view", kind: "board", make: "choice" })).data;
    const rows = `${data.id}/table/rows`;
    const wrong = await call(writer, "POST", rows, { title: "Fair", values: { [cost as string]: "a lot" } });
    expect(wrong).toMatchObject({ status: 422, data: { values: [{ name: "Cost" }] } });
    const before = (await call(owner, "GET", `${data.id}/table/stamp`)).data.stamp;
    const added = await call(writer, "POST", rows, { title: "Fair", values: { [cost as string]: "1,200" } });
    expect(added).toMatchObject({ status: 200, data: { inView: true, row: { title: "Fair" } } });
    expect((await call(owner, "GET", `${data.id}/table/stamp`)).data.stamp).not.toBe(before);
    const row = (added.data.row as { id: string }).id;
    expect(await call(owner, "PATCH", `${row}/values`, { values: { [cost as string]: 5 } })).toMatchObject({
      status: 200,
      data: { row: { values: { [cost as string]: 5 } } },
    });
    expect((await call(owner, "GET", rows)).data).toMatchObject({
      kind: "rows",
      total: 1,
      sums: { [cost as string]: 5 },
    });
    expect((await call(owner, "GET", `${rows}?view=${board as string}&group=`)).data).toMatchObject({
      kind: "board",
      groups: [{ key: null, total: 1 }],
    });
    // Only what a list to choose from needs, whatever the first view filters.
    expect((await call(owner, "GET", `${rows}?find=fai`)).data).toMatchObject({
      rows: [{ id: row, title: "Fair" }],
    });
    expect((await call(owner, "GET", `${rows}?find=x`)).data).toMatchObject({ rows: [] });
    expect(await call(viewer, "GET", rows)).toMatchObject({ status: 403 });
    expect(await call(viewer, "GET", `${rows}?find=fai`)).toMatchObject({ status: 403 });
    expect(await call(viewer, "PATCH", `${row}/values`, { title: "X" })).toMatchObject({ status: 403 });
    expect(await call(owner, "POST", `${row}/links`, { column: cost, add: ["x"] })).toMatchObject({
      status: 400,
    });
  });
});
