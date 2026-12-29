import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientProvider,
} from "@modelcontextprotocol/client";
import { buildSessionCookie } from "@studio/core/auth/cookie";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { createSession } from "@studio/core/auth/sessions";
import { guardTool } from "@studio/core/tools/guard";
import { authorizationServerMetadata, protectedResourceMetadata } from "@studio/core/tools/oauth/addresses";
import { handleConsent } from "@studio/core/tools/oauth/consent";
import { handleRegister, handleToken } from "@studio/core/tools/oauth/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refusalAnswer } from "./answers";
import { handleMcp } from "./mcp";
import { createStudioFixture, type StudioFixture } from "./testing/fixture";

/**
 * The official MCP client finds the sign-in, registers, asks a member and renews its access, knowing only the address
 * of /mcp. It checks the Studio's documents and answers against the MCP specification on the way.
 */

let fx: StudioFixture;
let calls: string[];
beforeAll(async () => {
  fx = await createStudioFixture();
});
afterAll(() => fx.close());

const RETURN = "http://127.0.0.1:41234/callback";
const origin = () => fx.studio.appUrl.replace(/\/$/, "");

/** What the web app's route files do. */
async function serve(url: string | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(url, init);
  const { pathname } = new URL(request.url);
  calls.push(`${request.method} ${pathname}`);
  const { auth } = fx.studio;
  if (pathname === "/.well-known/oauth-protected-resource/mcp")
    return Response.json(protectedResourceMetadata(origin()));
  if (pathname === "/.well-known/oauth-authorization-server")
    return Response.json(authorizationServerMetadata(origin()));
  if (pathname === "/oauth/register") return handleRegister(auth, request);
  if (pathname === "/oauth/token") return handleToken(auth, request);
  if (pathname !== "/mcp") return new Response(null, { status: 404 });
  const guard = await guardTool(auth, request, "mcp");
  return guard.ok
    ? handleMcp(fx.studio, guard.caller, request)
    : refusalAnswer(guard.refusal, origin(), request.headers.has("authorization"));
}

/** A tool on the member's computer that remembers what it was given. */
function tool() {
  const kept: {
    client?: Awaited<ReturnType<OAuthClientProvider["clientInformation"]>>;
    tokens?: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
    verifier?: string;
    page?: URL;
  } = {};
  const provider: OAuthClientProvider = {
    redirectUrl: RETURN,
    clientMetadata: { client_name: "Test Tool", redirect_uris: [RETURN] },
    state: () => "state-1",
    clientInformation: () => kept.client,
    saveClientInformation: (value) => void (kept.client = value),
    tokens: () => kept.tokens,
    saveTokens: (value) => void (kept.tokens = value),
    redirectToAuthorization: (page) => void (kept.page = page),
    saveCodeVerifier: (value) => void (kept.verifier = value),
    codeVerifier: () => kept.verifier!,
  };
  const transport = () =>
    new StreamableHTTPClientTransport(new URL(`${origin()}/mcp`), { authProvider: provider, fetch: serve });
  const connect = async (through = transport()) => {
    const client = new Client({ name: "test-tool", version: "1.0.0" });
    await client.connect(through);
    return client;
  };
  return { kept, transport, connect };
}

/** The member opens the page and allows it. */
async function allow(page: URL, scopes: string[]): Promise<URL> {
  const { auth } = fx.studio;
  const { token, session } = await createSession(auth, { memberId: fx.auth.ownerId });
  const response = await handleConsent(
    auth,
    new Request(`${origin()}/api/oauth/consent`, {
      method: "POST",
      headers: {
        cookie: buildSessionCookie(token, { appUrl: auth.appUrl }).split(";")[0]!,
        origin: origin(),
        "x-csrf-token": csrfTokenFor(session.csrfSecret),
      },
      body: JSON.stringify({ query: page.search.slice(1), allow: true, scopes }),
    }),
  );
  expect(response.status).toBe(200);
  return new URL(((await response.json()) as { location: string }).location);
}

describe("the official MCP client", () => {
  it("connects from the address alone, and renews its access by itself after an hour", async () => {
    calls = [];
    const { kept, transport, connect } = tool();
    const first = transport();
    await expect(connect(first)).rejects.toThrow(UnauthorizedError);
    expect(calls).toEqual(
      expect.arrayContaining([
        "GET /.well-known/oauth-protected-resource/mcp",
        "GET /.well-known/oauth-authorization-server",
        "POST /oauth/register",
      ]),
    );
    expect(kept.page!.href.startsWith(`${origin()}/oauth/authorize?`)).toBe(true);
    expect(Object.fromEntries(kept.page!.searchParams)).toMatchObject({
      resource: `${origin()}/mcp`,
      code_challenge_method: "S256",
      state: "state-1",
      // The member can allow writing in one go; publishing is offered and never chosen beforehand.
      scope: "read write publish docs",
    });

    const answer = await allow(kept.page!, ["read"]);
    expect(answer.searchParams.get("state")).toBe("state-1");
    // Checks the issuer in the answer (RFC 9207) before it sends the code.
    await first.finishAuth(answer.searchParams);
    const client = await connect();
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);

    const before = kept.tokens!.refresh_token;
    fx.auth.clock.advance(3_600_001);
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    expect(kept.tokens!.refresh_token).not.toBe(before);
    await client.close();
  });

  it("does not send the code when the answer names another issuer", async () => {
    calls = [];
    const { kept, transport, connect } = tool();
    const first = transport();
    await expect(connect(first)).rejects.toThrow(UnauthorizedError);
    const answer = await allow(kept.page!, ["read"]);
    answer.searchParams.set("iss", "https://other.example");
    await expect(first.finishAuth(answer.searchParams)).rejects.toThrow();
    expect(calls).not.toContain("POST /oauth/token");
  });
});
