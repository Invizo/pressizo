import { beforeEach, describe, expect, it, vi } from "vitest";

const guardRequest = vi.hoisted(() => vi.fn());
const handleCallback = vi.hoisted(() => vi.fn());
const APP = vi.hoisted(() => ({ url: "http://localhost:3010" }));
vi.mock("../../../../../lib/guard", () => ({ guardRequest }));
vi.mock("../../../../../lib/accounts", () => ({ browserSession: () => ({ memberId: "m", sessionId: "s" }) }));
vi.mock("../../../../../lib/network-setup", () => ({
  accountDepsWithSetup: async () => ({ appUrl: APP.url }),
}));
vi.mock("@studio/core/config", () => ({ config: () => ({ APP_URL: APP.url }) }));
vi.mock("@studio/networks/accounts/connect", () => ({ handleCallback }));

import { GET } from "./route";

const visit = (network: string, host: string) =>
  GET(
    new Request(`http://0.0.0.0:3000/api/accounts/callback/${network}?state=a&code=b`, { headers: { host } }),
    {
      params: Promise.resolve({ network }),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  APP.url = "http://localhost:3010";
  guardRequest.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
});

describe("the callback from X on a local Studio", () => {
  it("sends 127.0.0.1 on to the address with the session, and does nothing else there", async () => {
    const response = await visit("x", "127.0.0.1:3010");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3010/api/accounts/callback/x?state=a&code=b",
    );
    expect(guardRequest).not.toHaveBeenCalled();
    expect(handleCallback).not.toHaveBeenCalled();
  });

  it("still needs the signed-in session at the Studio's own address", async () => {
    expect((await visit("x", "localhost:3010")).status).toBe(401);
    expect(handleCallback).not.toHaveBeenCalled();
  });

  it("goes nowhere for another host, another network or a public Studio", async () => {
    expect((await visit("x", "evil.example.com")).status).toBe(401);
    expect((await visit("linkedin", "127.0.0.1:3010")).status).toBe(401);
    APP.url = "https://studio.example.com";
    expect((await visit("x", "127.0.0.1:3010")).status).toBe(401);
  });
});
