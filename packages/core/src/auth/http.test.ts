import { describe, expect, it } from "vitest";
import { clientIp, proxyTrust } from "./http";

const from = (values: Record<string, string>) => new Headers(values);
const both = from({ "x-forwarded-for": "198.51.100.7, 203.0.113.9", "cf-connecting-ip": "192.0.2.44" });

describe("the caller's network address", () => {
  it("is not known without a proxy, whatever the headers say", () => {
    expect(clientIp(both, proxyTrust({ TRUST_PROXY: false }))).toBeNull();
    expect(
      clientIp(both, proxyTrust({ TRUST_PROXY: false, CLIENT_IP_HEADER: "cf-connecting-ip" })),
    ).toBeNull();
  });

  it("is the last entry of X-Forwarded-For behind a proxy", () => {
    expect(clientIp(both, proxyTrust({ TRUST_PROXY: true }))).toBe("203.0.113.9");
    expect(clientIp(from({}), proxyTrust({ TRUST_PROXY: true }))).toBeNull();
  });

  it("comes from the named header when a service stands in front of the proxy", () => {
    const trust = proxyTrust({ TRUST_PROXY: true, CLIENT_IP_HEADER: "cf-connecting-ip" });
    expect(clientIp(both, trust)).toBe("192.0.2.44");
    expect(clientIp(from({ "cf-connecting-ip": " 2001:db8::1 " }), trust)).toBe("2001:db8::1");
  });

  it("stays unknown when that header is missing or no address, and is not guessed from another one", () => {
    const trust = proxyTrust({ TRUST_PROXY: true, CLIENT_IP_HEADER: "cf-connecting-ip" });
    expect(clientIp(from({ "x-forwarded-for": "203.0.113.9" }), trust)).toBeNull();
    expect(clientIp(from({ "cf-connecting-ip": "somebody" }), trust)).toBeNull();
  });
});
