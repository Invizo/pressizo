import { describe, expect, it } from "vitest";
import { scrub } from "./redact";

/** Put together here, so a search for secrets in this repository does not stop at a test. */
const pemLine = (edge: "BEGIN" | "END") => `-----${edge} RSA ${"PRIVATE"} KEY-----`;

describe("log redaction", () => {
  it("hides secrets by key name, at any depth, in any letter case", () => {
    const out = scrub({
      accessToken: "tok-1",
      refreshToken: "tok-2",
      nested: { Authorization: "Bearer abc", appPassword: "pw", api_key: "k", deep: { clientSecret: "s" } },
      cookie: "studio_session=zzz",
      "set-cookie": "studio_session=zzz",
      privateKey: pemLine("BEGIN"),
      keep: "visible",
    }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/tok-1|tok-2|abc|"pw"|"k"|"s"|zzz|BEGIN/);
    expect(out.keep).toBe("visible");
  });

  it("hides sign-in codes but keeps error codes", () => {
    const out = scrub({ code: "482913", otp: "123456", signInCode: "482913" }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/482913|123456/);
    expect((scrub({ code: "conflict" }) as { code: string }).code).toBe("conflict");
  });

  it("hides email addresses and message content", () => {
    const out = scrub({
      email: "person@example.com",
      to: "other@example.com",
      mainText: "Our launch post text",
      body: "Hello there",
      note: "sent to someone@example.com about it",
      count: 3,
    }) as Record<string, unknown>;
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/example\.com|launch post|Hello there/);
    expect(out.count).toBe(3);
  });

  it("cleans free text: bearer tokens, session cookies, token query values, private keys", () => {
    const out = scrub(
      "call failed: Authorization: Bearer sk_live_abcdef123 cookie studio_session=abc.def url https://x.example.com/cb?code=9999&access_token=qq&state=ok",
    ) as string;
    expect(out).not.toMatch(/sk_live|abc\.def|access_token=qq|code=9999/);
    expect(out).toContain("state=ok");
  });

  it("drops the bound values a database error lists", () => {
    const out = scrub(
      new Error('Failed query: insert into "x" values ($1)\nparams: tok_secret_value,12'),
    ) as {
      message: string;
    };
    expect(out.message).toContain("Failed query");
    expect(out.message).not.toContain("tok_secret_value");
  });

  it("turns errors into plain objects without secrets in the message", () => {
    const out = scrub(new Error("bad Bearer abc123 for me@example.com")) as { message: string; name: string };
    expect(out.name).toBe("Error");
    expect(out.message).not.toMatch(/abc123|me@example/);
  });

  it("survives circular objects and leaves the input untouched", () => {
    const a: Record<string, unknown> = { token: "x" };
    a.self = a;
    expect(() => scrub(a)).not.toThrow();
    expect(a.token).toBe("x");
  });
});

describe("log redaction of connection setup values", () => {
  it("hides every field the credential store and the setup routes use, by key", () => {
    const out = scrub({
      clientSecret: "cs-1",
      client_secret: "cs-2",
      appSecret: "as-3",
      webhookSecret: "wh-4",
      privateKey: "pk-5",
      apiKey: "ak-6",
      credentialEnc: "enc-7",
      valuesEnc: "enc-8",
      values: { clientId: "visible-id", clientSecret: "cs-9" },
      group: "x",
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/cs-1|cs-2|as-3|wh-4|pk-5|ak-6|enc-7|cs-9/);
    expect(out.group).toBe("x");
  });

  it("hides setup values written into an error message, as JSON or as a form body", () => {
    const failed = new Error(
      'token exchange failed: {"client_secret":"cs-live-1","client_id":"id-1","error":"invalid_client"} ' +
        "body=grant_type=authorization_code&client_secret=cs-live-2&code=abc " +
        'webhookSecret: "wh-live-3" app_password=pw-live-4',
    );
    const text = JSON.stringify(scrub({ err: failed }));
    expect(text).not.toMatch(/cs-live-1|cs-live-2|wh-live-3|pw-live-4/);
    expect(text).toContain("invalid_client");
  });

  it("hides a PEM private key inside text", () => {
    const pem = [pemLine("BEGIN"), "MIIEpAIBAAKCAQEA", pemLine("END")].join("\n");
    expect(JSON.stringify(scrub({ message: `key was ${pem} ok` }))).not.toContain("MIIEpAIBAAKCAQEA");
  });
});
