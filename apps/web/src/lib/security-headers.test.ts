import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, newNonce, securityHeaders } from "./security-headers";

const base = {
  nonce: "abc123",
  development: false,
  trustProxy: true,
  storageOrigins: [] as string[],
};

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.split(" ")[0] === name);

describe("security headers", () => {
  it("sends every required header", () => {
    const h = securityHeaders(base);
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toContain("camera=()");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["cross-origin-opener-policy"]).toBe("same-origin");
  });

  it("sends HSTS only behind the TLS proxy", () => {
    expect(securityHeaders({ ...base, trustProxy: false })["strict-transport-security"]).toBeUndefined();
  });

  it("scripts need the nonce, with no unsafe-inline or eval in production", () => {
    const csp = contentSecurityPolicy(base);
    const script = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("lets forms post only to the origins it is given (GitHub, for creating the App)", () => {
    expect(contentSecurityPolicy({ ...base, formOrigins: ["https://github.com"] })).toContain(
      "form-action 'self' https://github.com",
    );
  });

  it("allows eval only in development", () => {
    expect(contentSecurityPolicy({ ...base, development: true })).toContain("'unsafe-eval'");
  });

  it("lets images and videos load from storage, and videos from nowhere else", () => {
    const csp = contentSecurityPolicy({
      ...base,
      storageOrigins: ["https://files.example.com"],
    });
    expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob: https://files.example.com");
    expect(directive(csp, "media-src")).toBe("media-src 'self' blob: https://files.example.com");
  });

  it("tells the browser to use https everywhere, except when storage itself uses http", () => {
    const upgrade = "upgrade-insecure-requests";
    expect(directive(contentSecurityPolicy(base), upgrade)).toBe(upgrade);
    expect(
      directive(contentSecurityPolicy({ ...base, storageOrigins: ["https://files.example.com"] }), upgrade),
    ).toBe(upgrade);
    expect(
      directive(contentSecurityPolicy({ ...base, storageOrigins: ["http://localhost:9000"] }), upgrade),
    ).toBeUndefined();
  });

  it("makes a fresh nonce every time", () => {
    expect(newNonce()).not.toBe(newNonce());
    expect(newNonce()).toMatch(/^[A-Za-z0-9+/=]{20,}$/);
  });
});
