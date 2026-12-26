import { describe, expect, it } from "vitest";
import http from "node:http";
import https from "node:https";
import { isBlockedUrl } from "./network-guard";

describe("test network guard", () => {
  it("blocks github.com and real networks", async () => {
    expect(isBlockedUrl("https://api.github.com/repos/example-org/example-store")).toBe(true);
    expect(isBlockedUrl("https://graph.facebook.com/v1/me")).toBe(true);
    await expect(fetch("https://api.github.com/zen")).rejects.toThrow(/not allowed in tests/);
  });

  it("allows local mock servers", () => {
    expect(isBlockedUrl("http://mock-servers:4010/github/repos")).toBe(false);
    expect(isBlockedUrl("http://localhost:4010")).toBe(false);
  });
});

describe("planted real-host requests fail", () => {
  const realHosts = [
    "api.github.com",
    "github.com",
    "raw.githubusercontent.com",
    "api.x.com",
    "x.com",
    "upload.twitter.com",
    "api.linkedin.com",
    "www.linkedin.com",
    "bsky.social",
    "public.api.bsky.app",
    "graph.facebook.com",
    "www.facebook.com",
    "graph.instagram.com",
    "graph.threads.com",
    "graph.threads.net",
    "threads.com",
    "www.googleapis.com",
    "oauth2.googleapis.com",
    "accounts.google.com",
    "api.cloudflare.com",
    "api.openai.com",
    "api.anthropic.com",
    "api.deepseek.com",
    "api.z.ai",
    "api.commandcode.ai",
    "openrouter.ai",
  ];

  it("fetch to every real host is refused", async () => {
    for (const host of realHosts) {
      await expect(fetch(`https://${host}/planted`)).rejects.toThrow(/not allowed in tests/);
    }
  });

  it("node:http and node:https requests to real hosts are refused", () => {
    expect(() => https.request("https://graph.facebook.com/v27.0/me")).toThrow(/not allowed in tests/);
    expect(() => https.get({ hostname: "api.github.com", path: "/zen" })).toThrow(/not allowed in tests/);
    expect(() => http.get("http://bsky.social/xrpc/x")).toThrow(/not allowed in tests/);
    expect(() => http.request(new URL("http://api.x.com/2/tweets"), { method: "POST" })).toThrow(
      /not allowed in tests/,
    );
    expect(() => http.request({ host: "www.googleapis.com", port: 443 })).toThrow(/not allowed in tests/);
  });

  it("still lets local and compose-network hosts through", async () => {
    const server = http.createServer((_req, res) => res.end("ok"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("ok");
      const body = await new Promise<string>((resolve, reject) => {
        http
          .get({ hostname: "127.0.0.1", port, path: "/" }, (res) => {
            let t = "";
            res.on("data", (c) => (t += c));
            res.on("end", () => resolve(t));
          })
          .on("error", reject);
      });
      expect(body).toBe("ok");
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("does not block look-alike names that merely contain a blocked word", () => {
    expect(isBlockedUrl("http://mocks:4010/github/x")).toBe(false);
    expect(isBlockedUrl("http://notgithub.com/")).toBe(false);
  });
});
