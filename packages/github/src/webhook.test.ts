import { describe, expect, it } from "vitest";
import { signInstallState, verifyInstallState } from "./install-state";
import { signWebhookBody, verifyWebhookSignature } from "./webhook";

const secret = "test-only-webhook-secret";
const body = JSON.stringify({ zen: "Keep it logically awesome." });

describe("webhook signature", () => {
  it("accepts the signature of the exact bytes", () => {
    expect(verifyWebhookSignature(secret, body, signWebhookBody(secret, body))).toBe(true);
  });
  it("refuses a changed body, a wrong secret, a missing or malformed header", () => {
    const good = signWebhookBody(secret, body);
    expect(verifyWebhookSignature(secret, body + " ", good)).toBe(false);
    expect(verifyWebhookSignature("other", body, good)).toBe(false);
    expect(verifyWebhookSignature(secret, body, null)).toBe(false);
    expect(verifyWebhookSignature(secret, body, "")).toBe(false);
    expect(verifyWebhookSignature(secret, body, good.replace("sha256=", "sha1="))).toBe(false);
    expect(verifyWebhookSignature(secret, body, good.slice(0, -2))).toBe(false);
    expect(verifyWebhookSignature(secret, body, good.toUpperCase())).toBe(false);
  });
  it("refuses everything when no secret is set", () => {
    expect(verifyWebhookSignature("", body, signWebhookBody("", body))).toBe(false);
  });
});

describe("install state", () => {
  const now = new Date("2027-01-10T09:00:00Z");
  it("binds the return trip to the member and expires", () => {
    const state = signInstallState("k", "member-1", now);
    expect(verifyInstallState("k", "member-1", state, now)).toBe(true);
    expect(verifyInstallState("k", "member-2", state, now)).toBe(false);
    expect(verifyInstallState("other", "member-1", state, now)).toBe(false);
    expect(verifyInstallState("k", "member-1", state, new Date(now.getTime() + 16 * 60_000))).toBe(false);
    expect(verifyInstallState("k", "member-1", null, now)).toBe(false);
    expect(verifyInstallState("k", "member-1", "a.b", now)).toBe(false);
  });
});
