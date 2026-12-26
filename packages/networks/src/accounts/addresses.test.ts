import { describe, expect, it } from "vitest";
import { callbackHop, networkReach, redirectUri } from "./config";
import { NETWORK_IDS } from "../media-limits";

const LOCAL = "http://localhost:3010";
const PUBLIC = "https://studio.example.com";

describe("callback addresses", () => {
  it("X gets 127.0.0.1 for a local Studio, because X does not take localhost", () => {
    expect(redirectUri(LOCAL, "x")).toBe("http://127.0.0.1:3010/api/accounts/callback/x");
    expect(redirectUri("http://localhost/", "x")).toBe("http://127.0.0.1/api/accounts/callback/x");
  });

  it("every other network, and X on a real address, keeps the Studio's own address", () => {
    for (const id of NETWORK_IDS) {
      expect(redirectUri(PUBLIC, id)).toBe(`${PUBLIC}/api/accounts/callback/${id}`);
      if (id !== "x") expect(redirectUri(LOCAL, id)).toBe(`${LOCAL}/api/accounts/callback/${id}`);
    }
    expect(redirectUri("https://localhost.example.com", "x")).toBe(
      "https://localhost.example.com/api/accounts/callback/x",
    );
  });
});

describe("coming back from X to a local Studio", () => {
  const query = new URLSearchParams({ state: "s 1", code: "c&2" });

  it("moves the browser from 127.0.0.1 to the address it signed in at, keeping the answer", () => {
    expect(callbackHop(LOCAL, "x", "127.0.0.1:3010", query)).toBe(
      "http://localhost:3010/api/accounts/callback/x?state=s+1&code=c%262",
    );
  });

  it("does nothing anywhere else, so it cannot be used to send people around", () => {
    expect(callbackHop(LOCAL, "x", "localhost:3010", query)).toBeNull();
    expect(callbackHop(LOCAL, "x", "127.0.0.1:9999", query)).toBeNull();
    expect(callbackHop(LOCAL, "x", "evil.example.com", query)).toBeNull();
    expect(callbackHop(LOCAL, "x", null, query)).toBeNull();
    expect(callbackHop(LOCAL, "linkedin", "127.0.0.1:3010", query)).toBeNull();
    expect(callbackHop(PUBLIC, "x", "127.0.0.1", query)).toBeNull();
    expect(callbackHop("http://127.0.0.1:3010", "x", "127.0.0.1:3010", query)).toBeNull();
  });
});

describe("what works at the address the Studio runs at", () => {
  const PUBLIC_FILES = "https://files.example.com";
  const LOCAL_FILES = "http://localhost:9010";

  it("at localhost LinkedIn connects and posts everything, Instagram connects but cannot fetch files", () => {
    expect(networkReach("linkedin", LOCAL, LOCAL_FILES)).toEqual({
      connect: { ok: true, note: null },
      text: { ok: true, note: null },
      files: { ok: true, note: null },
    });
    const instagram = networkReach("instagram", LOCAL, LOCAL_FILES);
    expect(instagram.connect.ok).toBe(true);
    expect(instagram.files.ok).toBe(false);
    expect(instagram.files.note).toContain(LOCAL_FILES);
    expect(instagram.files.note).toContain("public https address");
  });

  it("names why Threads cannot be connected, and what to know about X", () => {
    const threads = networkReach("threads", LOCAL, LOCAL_FILES);
    expect(threads.connect.ok).toBe(false);
    expect(threads.connect.note).toContain(LOCAL);
    const x = networkReach("x", LOCAL, LOCAL_FILES);
    expect(x.connect.ok).toBe(true);
    expect(x.connect.note).toContain("127.0.0.1");
  });

  it("at a public address with local files only the networks that fetch files are limited", () => {
    const limited = NETWORK_IDS.filter((id) => !networkReach(id, PUBLIC, LOCAL_FILES).files.ok);
    expect(limited).toEqual(["instagram", "threads"]);
    for (const id of NETWORK_IDS) expect(networkReach(id, PUBLIC, LOCAL_FILES).connect.ok, id).toBe(true);
  });

  it("at a public address with public files nothing is limited by the address", () => {
    for (const id of NETWORK_IDS) {
      const reach = networkReach(id, PUBLIC, PUBLIC_FILES);
      expect(reach.connect, id).toEqual({ ok: true, note: null });
      expect(reach.files, id).toEqual({ ok: true, note: null });
    }
  });

  it("says that a network takes no post without a file, at every address", () => {
    const only = NETWORK_IDS.filter((id) => !networkReach(id, PUBLIC, PUBLIC_FILES).text.ok);
    expect(only).toEqual(["instagram", "youtube"]);
  });
});
