import { describe, expect, it } from "vitest";
import { isPersonsBrowser, replaceUrls } from "./short-links";

describe("replaceUrls", () => {
  const swap = (text: string) => replaceUrls(text, async (url) => `<${url}>`);

  it.each([
    ["Read https://example.com/a.", "Read <https://example.com/a>."],
    ["(see https://example.com/a)", "(see <https://example.com/a>)"],
    ["https://example.com/a_(b) and more", "<https://example.com/a_(b)> and more"],
    [
      "https://example.com/?a=1&b=2, http://example.com!",
      "<https://example.com/?a=1&b=2>, <http://example.com>!",
    ],
    ["No address: example.com", "No address: example.com"],
  ])("%s", async (text, expected) => {
    expect(await swap(text)).toBe(expected);
  });
});

describe("isPersonsBrowser", () => {
  it("counts browsers, also the ones inside the apps of the networks", () => {
    expect(
      isPersonsBrowser(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36",
      ),
    ).toBe(true);
    expect(
      isPersonsBrowser(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/500.0]",
      ),
    ).toBe(true);
  });

  it.each([
    null,
    "",
    "Twitterbot/1.0",
    "LinkedInBot/1.0 (compatible; Mozilla/5.0)",
    "facebookexternalhit/1.1",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "curl/8.7.1",
  ])("does not count %s", (agent) => {
    expect(isPersonsBrowser(agent)).toBe(false);
  });
});
