import { afterEach, describe, expect, it, vi } from "vitest";
import { aiText as t } from "../../lib/ai-text";
import { askAi } from "./ask";

afterEach(() => vi.unstubAllGlobals());

/** A server that sends these pieces, cut wherever the network cuts them. */
function serve(pieces: string[], breaks = false) {
  const encoder = new TextEncoder();
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(
        new ReadableStream({
          async start(controller) {
            for (const piece of pieces) {
              controller.enqueue(encoder.encode(piece));
              await new Promise((r) => setTimeout(r));
            }
            if (breaks) controller.error(new Error("gone"));
            else controller.close();
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function ask() {
  const got: string[] = [];
  const result = await askAi({
    csrfToken: "t",
    body: { action: "draft" },
    signal: new AbortController().signal,
    onText: (text) => got.push(text),
  });
  return { got, result };
}

describe("askAi", () => {
  it("hands over each piece, also when a line arrives in two parts and empty lines lie between", async () => {
    const fetchMock = serve(['{"text":"Hel', 'lo "}\n\n{"text":"wor', 'ld"}\n{"done":true}\n']);
    expect(await ask()).toEqual({ got: ["Hello ", "world"], result: { ok: true } });
    const init = fetchMock.mock.calls[0]![1];
    expect(JSON.parse(String(init.body))).toEqual({ action: "draft", stream: true });
    expect(init.headers).toMatchObject({ "x-csrf-token": "t" });
  });

  it("keeps the pieces before a failure and passes its reason on", async () => {
    serve(['{"text":"Hel"}\n{"error":"cut_off","message":"The answer was cut off."}\n']);
    expect(await ask()).toEqual({ got: ["Hel"], result: { ok: false, message: "The answer was cut off." } });
  });

  it("says so when the connection breaks, or ends without an end, in the middle", async () => {
    serve(['{"text":"Hel"}\n'], true);
    expect(await ask()).toEqual({ got: ["Hel"], result: { ok: false, message: t.brokeOff } });
    serve(['{"text":"Hel"}\n']);
    expect((await ask()).result).toEqual({ ok: false, message: t.brokeOff });
  });

  it("shows the server's own words when it refuses, and plain ones without a connection", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ message: "Too many requests." }, { status: 429 }));
    expect((await ask()).result).toEqual({ ok: false, message: "Too many requests." });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    expect((await ask()).result).toEqual({ ok: false, message: t.noNetwork });
  });
});
