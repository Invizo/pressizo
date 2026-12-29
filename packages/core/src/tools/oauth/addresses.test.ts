import { describe, expect, it } from "vitest";
import {
  answerAddress,
  authorizationServerMetadata,
  isPublicIp,
  matchesDeclared,
  parseReturnAddress,
  protectedResourceMetadata,
} from "./addresses";

describe("return addresses a tool may declare", () => {
  it.each([
    "https://claude.example/callback",
    "https://claude.example:8443/callback?x=1",
    "http://localhost:51234/callback",
    "http://127.0.0.1/callback",
    "http://[::1]:9000/callback",
    "cursor://anysphere.example/callback",
    "com.example.app:/oauth",
  ])("takes %s", (value) => expect(parseReturnAddress(value)).not.toBeNull());

  it.each([
    ["plain http on another machine", "http://claude.example/callback"],
    ["a host that only starts like localhost", "http://localhost.example/callback"],
    ["a fragment", "https://claude.example/callback#x"],
    ["an empty fragment", "https://claude.example/callback#"],
    ["a name in the address", "https://studio@claude.example/callback"],
    ["a script", "javascript:alert(1)"],
    ["a script in capitals", "JavaScript:alert(1)"],
    ["a script hidden with a tab", "java\tscript:alert(1)"],
    ["inline content", "data:text/html,hi"],
    ["a local file", "file:///etc/hosts"],
    ["a system tool", "ms-msdt:/id"],
    ["a backslash", "https:\\\\claude.example/callback"],
    ["a path only", "/callback"],
    ["nothing", ""],
    ["something else", 7],
  ])("refuses %s", (_what, value) => expect(parseReturnAddress(value)).toBeNull());
});

describe("a return address must be a declared one", () => {
  const declared = ["https://claude.example/callback", "http://localhost/callback", "cursor://app/cb"];
  it("takes the same address, and another port on this computer", () => {
    expect(matchesDeclared(declared, "https://claude.example/callback")).toBe(true);
    expect(matchesDeclared(declared, "http://localhost:51234/callback")).toBe(true);
    expect(matchesDeclared(declared, "cursor://app/cb")).toBe(true);
  });
  it.each([
    "https://claude.example/callback/",
    "https://claude.example/callback?next=x",
    "https://claude.example:8443/callback",
    "https://claude.example.evil.example/callback",
    "http://localhost:51234/other",
    "http://localhost:51234/callback?x=1",
    "http://127.0.0.1:51234/callback",
    "cursor://app/other",
    "javascript:alert(1)",
  ])("refuses %s", (given) => expect(matchesDeclared(declared, given)).toBe(false));
  it("refuses a script even if someone managed to declare it", () => {
    expect(matchesDeclared(["javascript:alert(1)"], "javascript:alert(1)")).toBe(false);
  });
});

describe("the answer's address", () => {
  it("keeps a query that is already there and leaves out what is not set", () => {
    expect(
      answerAddress("https://a.example/cb?x=1", { code: "c d", state: null, iss: "https://s.example" }),
    ).toBe("https://a.example/cb?x=1&code=c+d&iss=https%3A%2F%2Fs.example");
  });
});

describe("addresses on the public internet", () => {
  it.each(["93.184.215.14", "160.79.104.10", "2606:4700::6810:84e5", "2a00:1450:4001:80b::200e"])(
    "%s is one",
    (ip) => expect(isPublicIp(ip)).toBe(true),
  );
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:93.184.215.14",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "2001:0:7f00:1::",
    "2001:db8::1",
    "not-an-address",
  ])("%s is not", (ip) => expect(isPublicIp(ip)).toBe(false));
});

describe("the documents that lead a client to the sign-in", () => {
  it("name the resource, this Studio as its sign-in, and how it works", () => {
    const resource = protectedResourceMetadata("https://studio.example.com/");
    expect(resource).toMatchObject({
      resource: "https://studio.example.com/mcp",
      authorization_servers: ["https://studio.example.com"],
      scopes_supported: ["read", "write", "publish", "docs"],
      bearer_methods_supported: ["header"],
    });
    const server = authorizationServerMetadata("https://studio.example.com/");
    // RFC 8414: the issuer is exactly the address the document was found under, without a slash at the end.
    expect(server.issuer).toBe(resource.authorization_servers[0]);
    expect(server).toMatchObject({
      authorization_endpoint: "https://studio.example.com/oauth/authorize",
      token_endpoint: "https://studio.example.com/oauth/token",
      registration_endpoint: "https://studio.example.com/oauth/register",
      revocation_endpoint: "https://studio.example.com/oauth/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
  });
});
