import { describe, expect, it } from "vitest";
import type { DocAnswer } from "../docs-api";
import { replyOf } from "./port";

const no = (status: number, code = "", data: Record<string, unknown> = {}): DocAnswer<unknown> => ({
  ok: false,
  status,
  code,
  message: "words",
  data,
});

describe("what an answer means for an open doc", () => {
  it.each([
    ["no connection", no(0), { kind: "later" }],
    ["too many requests", no(429), { kind: "later" }],
    ["a server that is down", no(503), { kind: "later" }],
    ["somebody was faster", no(409, "behind", { steps: [] }), { kind: "behind", steps: [] }],
    ["the doc was locked", no(409, "locked"), { kind: "over", reason: "locked" }],
    ["the doc is gone or private now", no(404), { kind: "over", reason: "gone" }],
    ["away for too long", no(409, "too_far"), { kind: "over", reason: "too_far" }],
    ["steps nobody can read", no(400), { kind: "over", reason: "too_far" }],
    ["signed out", no(401), { kind: "refused", message: "words" }],
    [
      "all good",
      { ok: true, data: { version: 3 } } as DocAnswer<unknown>,
      { kind: "ok", data: { version: 3 } },
    ],
  ])("%s", (_, answer, reply) => expect(replyOf(answer)).toEqual(reply));
});
