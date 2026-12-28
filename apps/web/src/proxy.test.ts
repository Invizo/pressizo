import { unstable_doesMiddlewareMatch as matches } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";
import { config, proxy } from "./proxy";

const folder = vi.hoisted(() => ({ dir: "" }));
vi.mock("@studio/core/config", () => ({
  config: () => ({
    get BACKUP_DIR() {
      return folder.dir;
    },
  }),
}));
beforeEach(() => {
  folder.dir = mkdtempSync(join(tmpdir(), "studio-proxy-"));
});
afterEach(() => rmSync(folder.dir, { recursive: true, force: true }));

const request = (headers: Record<string, string> = {}) =>
  new NextRequest("https://studio.example.com/sign-in", { headers });

describe("proxy", () => {
  it("answers 413 for a declared body over the cap, before any route runs", async () => {
    const res = proxy(request({ "content-length": String(300 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe("too_large");
  });

  it("adds the policy header and passes the nonce on to the page", () => {
    const res = proxy(request({ "content-length": "10" }));
    expect(res.status).toBe(200);
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors 'none'");
    // NextResponse.next({request}) reports the forwarded request headers in this response header.
    expect(res.headers.get("x-middleware-override-headers")).toContain("x-nonce");
  });
});

describe("answers to websites", () => {
  const headersOf = (path: string) => proxy(new NextRequest(`https://studio.example.com${path}`)).headers;

  it("may run nothing, and only pictures may be shown on another site", () => {
    const posts = headersOf("/api/content/v1/shop/posts");
    const picture = headersOf("/api/content/v1/shop/images/a-1a2b3c4d.png");
    for (const headers of [posts, picture]) {
      expect(headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      );
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(posts.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(picture.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(headersOf("/api/v1/posts").get("cross-origin-resource-policy")).toBe("same-origin");
  });
});

describe("the page for a client", () => {
  it("is not stored, not indexed, and its address stays with the reader", () => {
    const at = (path: string) => proxy(new NextRequest(`https://studio.example.com${path}`)).headers;
    for (const path of ["/show/abc", "/show/abc/file/1"]) {
      expect(at(path).get("cache-control")).toBe("no-store");
      expect(at(path).get("x-robots-tag")).toBe("noindex, nofollow");
      expect(at(path).get("referrer-policy")).toBe("no-referrer");
    }
    expect(at("/posts").get("x-robots-tag")).toBeNull();
  });
});

describe("while a backup is imported", () => {
  const at = (path: string) => proxy(new NextRequest(`https://studio.example.com${path}`));
  const importing = (writtenAt = new Date()) => {
    const file = join(folder.dir, "maintenance.json");
    writeFileSync(file, JSON.stringify({ step: "Switching over" }));
    utimesSync(file, writtenAt, writtenAt);
  };

  it("a page says that the Studio comes back, and asks again by itself", async () => {
    importing();
    const res = at("/posts");
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("retry-after")).toBe("5");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const html = await res.text();
    expect(html).toContain("A backup is being restored");
    expect(html).toContain('http-equiv="refresh"');
  });

  it("a program gets the step as JSON", async () => {
    importing();
    for (const path of ["/api/backup/import", "/mcp", "/oauth/token"]) {
      const res = at(path);
      expect(res.status, path).toBe(503);
      expect(await res.json(), path).toMatchObject({ error: "maintenance", step: "Switching over" });
    }
  });

  it("the health checks go on, so nothing restarts the containers", () => {
    importing();
    expect(at("/api/health/live").status).toBe(200);
    expect(at("/api/health/ready").status).toBe(200);
  });

  it("opens again when the worker is gone, and when nothing is imported", () => {
    importing(new Date(Date.now() - 5 * 60_000));
    expect(at("/posts").status).toBe(200);
    rmSync(join(folder.dir, "maintenance.json"));
    expect(at("/posts").status).toBe(200);
  });
});

describe("uploads", () => {
  // Next keeps only the first 10 MB of a body for a route behind the proxy, so a longer video would arrive cut off.
  const UPLOADS = ["/api/media", "/api/v1/media", "/api/backup/import/file"];
  const goesThrough = (url: string) => matches({ config, nextConfig, url });

  it("reach their route without the proxy, and nothing else does", () => {
    for (const url of UPLOADS) expect(goesThrough(url), url).toBe(false);
    for (const url of [
      "/",
      "/files",
      "/api/media/00000000-0000-4000-8000-000000000000",
      "/api/mediation",
      "/api/v1/media/x",
      "/api/v1/me",
      "/api/backup/import",
      "/api/backup/import/check",
      "/mcp",
      "/x/api/media",
    ])
      expect(goesThrough(url), url).toBe(true);
  });

  it("still get headers that keep the answer from being used as a page", async () => {
    const rules = await nextConfig.headers!();
    for (const url of UPLOADS) {
      const names = rules.find((r) => r.source === url)?.headers.map((h) => h.key.toLowerCase());
      expect(names).toEqual(
        expect.arrayContaining(["content-security-policy", "x-content-type-options", "x-frame-options"]),
      );
    }
  });
});
