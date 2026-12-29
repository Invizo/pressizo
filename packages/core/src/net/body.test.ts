import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readJson } from "../auth/http";
import { readJsonBodyLarge } from "../ai/body";
import { readJsonBody, readJsonUpTo } from "../rbac/roles-http";
import { textOf } from "../tools/oauth/http";
import { readLimited, readText } from "./body";

/** A body that never ends and never says how long it is. `sent` counts what was taken from it. */
function endless() {
  const seen = { sent: 0 };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      // Stands for "never ends", without hanging a reader that takes everything.
      if (seen.sent > 20_000_000) return controller.close();
      seen.sent += 64 * 1024;
      controller.enqueue(new Uint8Array(64 * 1024).fill(97));
    },
  });
  const init = { method: "POST", body, duplex: "half" } as RequestInit;
  return { seen, request: new Request("http://studio.test/x", init) };
}
const post = (body: string) => new Request("http://studio.test/x", { method: "POST", body });

describe("a request body is read up to a limit", () => {
  it.each([
    ["sign-in and invites", (r: Request) => readJson(r), null],
    ["members' forms", (r: Request) => readJsonBody(r), {}],
    ["the text of a post", (r: Request) => readJsonUpTo(r, 100_000), null],
    ["the writing help", (r: Request) => readJsonBodyLarge(r), {}],
    ["the sign-in for tools", (r: Request) => textOf(r, 16_000), null],
    ["files", (r: Request) => readLimited(r, 100_000), null],
  ])("%s: an endless one is dropped early", async (_name, read, answer) => {
    const { seen, request } = endless();
    expect(await read(request)).toEqual(answer);
    expect(seen.sent).toBeLessThan(2_000_000);
  });

  it("counts characters, so a text in another script may be as long as one in English", async () => {
    expect(await readText(post("আ".repeat(1000)), 1000)).toBe("আ".repeat(1000));
    expect(await readText(post("আ".repeat(1001)), 1000)).toBeNull();
    expect(await readText(post(""), 1000)).toBe("");
  });

  it("tells a body that is too long from one that is not JSON", async () => {
    expect(await readJsonUpTo(post('{"a":1}'), 7)).toEqual({ a: 1 });
    expect(await readJsonUpTo(post('{"a":12}'), 7)).toBeNull();
    for (const broken of ["{", "", "[1]", "null"]) expect(await readJsonUpTo(post(broken), 7)).toEqual({});
    expect(await readJsonBody(post('{"a":12}'), 7)).toEqual({});
  });

  it("nothing in the product reads a request's body without one", () => {
    const root = new URL("../../../..", import.meta.url).pathname;
    const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "apps", "packages"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\/testing\//.test(f));
    const direct = /\b(?:request|req)\s*\.\s*(?:text|json|arrayBuffer|formData|blob|bytes)\(/;
    expect(files.filter((f) => direct.test(readFileSync(`${root}/${f}`, "utf8")))).toEqual([]);
  });
});
