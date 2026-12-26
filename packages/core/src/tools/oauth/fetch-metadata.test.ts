import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchClientDocument,
  METADATA_MAX_BYTES,
  METADATA_TIMEOUT_MS,
  parseClientAddress,
  type FetchDeps,
} from "./fetch-metadata";

const ADDRESS = new URL("https://tool.example/client.json");
const PUBLIC = [{ address: "93.184.215.14", family: 4 }];
const json = (body: string, over: Partial<{ status: number; contentType: string }> = {}) => ({
  status: 200,
  contentType: "application/json; charset=utf-8",
  body,
  ...over,
});
const deps = (over: FetchDeps = {}): Required<FetchDeps> => ({
  resolve: vi.fn(async () => PUBLIC),
  transport: vi.fn(async () => json('{"client_id":"x"}')),
  ...over,
});
afterEach(() => vi.useRealTimers());

describe("the address of a client's document", () => {
  it("is https with a path", () => {
    expect(parseClientAddress("https://tool.example/client.json")?.href).toBe(ADDRESS.href);
  });
  it.each([
    "http://tool.example/client.json",
    "https://tool.example",
    "https://tool.example/",
    "https://tool.example:8443/client.json",
    "https://tool.example/a/../client.json",
    "https://tool.example/client.json#x",
    "https://me@tool.example/client.json",
    "https://93.184.215.14/client.json",
    "https://127.0.0.1/client.json",
    "https://[::1]/client.json",
    "https://2130706433/client.json",
    "https://localhost/client.json",
    "https://postgres/client.json",
    "https://tool.example./client.json",
    "claude-code",
  ])("is not %s", (value) => expect(parseClientAddress(value)).toBeNull());
});

describe("reading a client's document", () => {
  it("connects to the addresses that were checked", async () => {
    const d = deps();
    await expect(fetchClientDocument(ADDRESS, d)).resolves.toEqual({ client_id: "x" });
    expect(d.transport).toHaveBeenCalledWith(ADDRESS, PUBLIC, expect.any(AbortSignal));
    expect(d.resolve).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a private address", [{ address: "10.0.0.5", family: 4 }]],
    ["this machine", [{ address: "::1", family: 6 }]],
    ["the cloud's metadata service", [{ address: "169.254.169.254", family: 4 }]],
    ["a public and a private one together", [...PUBLIC, { address: "192.168.0.10", family: 4 }]],
    ["none", []],
  ])("does not connect when the name leads to %s", async (_what, addresses) => {
    const d = deps({ resolve: async () => addresses });
    await expect(fetchClientDocument(ADDRESS, d)).rejects.toThrow("not a public address");
    expect(d.transport).not.toHaveBeenCalled();
  });

  it.each([
    ["a redirect", json("", { status: 302 }), "answered with 302"],
    ["an error", json("{}", { status: 500 }), "answered with 500"],
    ["a web page", json("{}", { contentType: "text/html" }), "not JSON"],
    ["broken JSON", json("{"), "not JSON"],
    ["a list", json("[]"), "not an object"],
    ["too much", json(`{"a":"${"x".repeat(METADATA_MAX_BYTES)}"}`), "too large"],
  ])("refuses %s", async (_what, answer, message) => {
    await expect(fetchClientDocument(ADDRESS, deps({ transport: async () => answer }))).rejects.toThrow(
      message,
    );
  });

  it("gives up after five seconds, also while the name is looked up", async () => {
    const never = () => new Promise<never>(() => {});
    const started = Date.now();
    await Promise.all([
      expect(fetchClientDocument(ADDRESS, deps({ resolve: never }))).rejects.toThrow("took too long"),
      expect(fetchClientDocument(ADDRESS, deps({ transport: never }))).rejects.toThrow("took too long"),
    ]);
    expect(Date.now() - started).toBeLessThan(METADATA_TIMEOUT_MS + 1_500);
  }, 10_000);

  it("does not pass on what the network said", async () => {
    const transport = async () => {
      throw new Error("connect ECONNREFUSED 93.184.215.14:443");
    };
    await expect(fetchClientDocument(ADDRESS, deps({ transport }))).rejects.toThrow("could not be reached");
  });
});
