import { describe, expect, it } from "vitest";
import { sanitizeDetails } from "./sanitize";

describe("sanitizeDetails", () => {
  it("removes token, secret and password fields at any depth", () => {
    const out = sanitizeDetails({
      network: "linkedin",
      accessToken: "AQX-real-token",
      nested: { refresh_token: "r1", clientSecret: "s", password: "p", appPassword: "ap" },
    });
    expect(out).toEqual({
      network: "linkedin",
      accessToken: "[removed]",
      nested: {
        refresh_token: "[removed]",
        clientSecret: "[removed]",
        password: "[removed]",
        appPassword: "[removed]",
      },
    });
  });

  it("removes sign-in codes and authorization headers", () => {
    const out = sanitizeDetails({
      code: "123456",
      headers: { Authorization: "Bearer abc", cookie: "sid=1" },
    });
    expect(JSON.stringify(out)).not.toMatch(/123456|Bearer abc|sid=1/);
  });

  it("removes bearer tokens found inside ordinary text", () => {
    const out = sanitizeDetails({
      error: "401 from api: Authorization: Bearer eyJhbGciOi.payload.sig rejected",
    });
    expect(out.error).toBe("401 from api: Authorization: Bearer [removed] rejected");
  });

  it("removes file contents", () => {
    const out = sanitizeDetails({ fileName: "a.png", content: "iVBORw0KGgo", data: Buffer.from("x") });
    expect(out).toEqual({ fileName: "a.png", content: "[removed]", data: "[removed]" });
  });

  it("keeps ordinary fields such as statusCode and counts", () => {
    const details = { statusCode: 403, attempts: 2, network: "x", tags: ["a", "b"] };
    expect(sanitizeDetails(details)).toEqual(details);
  });
});

describe("sanitizeDetails for connection setup", () => {
  it("removes every credential field name the store and the setup routes use", () => {
    const out = sanitizeDetails({
      group: "linkedin",
      clientSecret: "cs-1",
      appSecret: "as-2",
      webhookSecret: "wh-3",
      privateKey: "pk-4",
      credentialEnc: "enc-5",
      valuesEnc: "enc-6",
      values: { clientId: "id", clientSecret: "cs-7" },
    });
    expect(JSON.stringify(out)).not.toMatch(/cs-1|as-2|wh-3|pk-4|enc-5|cs-7/);
    expect(out.group).toBe("linkedin");
  });
});
