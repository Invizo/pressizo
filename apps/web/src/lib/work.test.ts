import { describe, expect, it } from "vitest";
import { workBody } from "./work";

const post = (text: string) =>
  new Request("http://studio.example.com/api/work/tasks", {
    method: "POST",
    body: JSON.stringify({ fields: { note: text } }),
  });

describe("the body of a change to a task", () => {
  it("holds the longest text twice, as the panel sends it, in any script", async () => {
    const note = "ক\n".repeat(10_000);
    const request = new Request("http://studio.example.com/api/work/tasks", {
      method: "PATCH",
      body: JSON.stringify({ fields: { note }, was: { note } }),
    });
    expect(await workBody(request)).toEqual({ ok: true, body: { fields: { note }, was: { note } } });
  });

  it("is refused when it is too long, and never read as a change of nothing", async () => {
    const read = await workBody(post("x".repeat(200_000)));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.response.status).toBe(413);
    expect(await read.response.json()).toMatchObject({ error: "too_long" });
  });
});
