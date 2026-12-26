import { setToolSettings } from "@studio/core/tools/access";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, WEB_APP_URL, type WebFixture } from "../../testing/web-fixture";

type Handler = (request: Request) => Response | Promise<Response>;
let fx: WebFixture;
let routes: Record<
  "resource" | "resourceAtRoot" | "server" | "register" | "token" | "revoke" | "consent",
  Handler
>;

beforeAll(async () => {
  fx = await createWebFixture();
  routes = {
    resource: (await import("../.well-known/oauth-protected-resource/mcp/route")).GET,
    resourceAtRoot: (await import("../.well-known/oauth-protected-resource/route")).GET,
    server: (await import("../.well-known/oauth-authorization-server/route")).GET,
    register: (await import("./register/route")).POST,
    token: (await import("./token/route")).POST,
    revoke: (await import("./revoke/route")).POST,
    consent: (await import("../api/oauth/consent/route")).POST,
  };
  await setToolSettings(
    fx.auth.db,
    { memberId: fx.auth.ownerId, email: "owner@example.com", name: "", ip: null },
    { access: "everyone", readOnly: false, publishing: false },
  );
});
afterAll(() => fx.close());

const get = async (route: Handler, path: string) => {
  const res = await route(fx.request(path));
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
};

describe("the addresses of the sign-in for tools", () => {
  it("lead from the resource to the sign-in, signed out", async () => {
    const resource = await get(routes.resource, "/.well-known/oauth-protected-resource/mcp");
    expect(resource.resource).toBe(`${WEB_APP_URL}/mcp`);
    expect(await get(routes.resourceAtRoot, "/.well-known/oauth-protected-resource")).toEqual(resource);
    const server = await get(routes.server, "/.well-known/oauth-authorization-server");
    expect(server.issuer).toBe((resource.authorization_servers as string[])[0]);
  });

  it("let a tool register, be allowed by a member, and get and give back access", async () => {
    const registered = await routes.register(
      new Request(`${WEB_APP_URL}/oauth/register`, {
        method: "POST",
        body: JSON.stringify({ client_name: "Test Tool", redirect_uris: ["http://127.0.0.1/cb"] }),
      }),
    );
    expect(registered.status).toBe(201);
    const { client_id } = (await registered.json()) as { client_id: string };
    // The pair from RFC 7636, appendix B.
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const redirect_uri = "http://127.0.0.1:40123/cb";
    const query = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri,
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      scope: "read",
    });
    const writer = await fx.signIn("writer");
    const allowed = await routes.consent(
      fx.request("/api/oauth/consent", writer, {
        method: "POST",
        body: JSON.stringify({ query: query.toString(), allow: true, scopes: ["read"] }),
      }),
    );
    const { location } = (await allowed.json()) as { location: string };
    const form = (path: string, fields: Record<string, string>) =>
      new Request(`${WEB_APP_URL}${path}`, { method: "POST", body: new URLSearchParams(fields) });
    const res = await routes.token(
      form("/oauth/token", {
        grant_type: "authorization_code",
        client_id,
        redirect_uri,
        code: new URL(location).searchParams.get("code")!,
        code_verifier: verifier,
      }),
    );
    expect(res.status).toBe(200);
    const { access_token } = (await res.json()) as { access_token: string };
    expect((await routes.revoke(form("/oauth/revoke", { token: access_token }))).status).toBe(200);
  });

  it("the consent address refuses a request without a session", async () => {
    const res = await routes.consent(fx.request("/api/oauth/consent", null, { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
  });
});
