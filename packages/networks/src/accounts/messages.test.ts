import { describe, expect, it } from "vitest";
import { ACCOUNT_MESSAGES } from "./messages";

describe("the 'not set up' messages", () => {
  const texts = [
    ACCOUNT_MESSAGES.notSetUp,
    ACCOUNT_MESSAGES.notSetUpFor("X"),
    ACCOUNT_MESSAGES.notSetUpMember("X"),
    ACCOUNT_MESSAGES.blueskyOff,
  ];

  it("point to the Set up form on the Accounts page", () => {
    expect(ACCOUNT_MESSAGES.notSetUpFor("X")).toContain("Set up X");
    expect(ACCOUNT_MESSAGES.notSetUpFor("X")).toContain("Accounts");
    expect(ACCOUNT_MESSAGES.notSetUpMember("X")).toContain("Ask an Owner");
  });

  it("never tell anyone to edit environment variables or say 'on this server'", () => {
    for (const text of texts) {
      expect(text).not.toMatch(/[A-Z]{2,}_[A-Z_]+/);
      expect(text).not.toMatch(/environment|server settings|on this server/i);
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
