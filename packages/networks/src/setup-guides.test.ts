import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { redirectUri } from "./accounts/config";
import { NETWORK_IDS } from "./media-limits";
import { SETUP_GUIDES, callbackAddresses, guideFor, setupGroupOf, stepsFor } from "./setup-guides";

const APP = "https://studio.example.com";
const root = resolve(__dirname, "../../..");

/** Every word of a network's steps. */
const words = (id: (typeof NETWORK_IDS)[number]) => JSON.stringify(guideFor(id).steps);

describe("setup guides", () => {
  it("has a guide for every network", () => {
    for (const id of NETWORK_IDS) expect(SETUP_GUIDES[id], id).toBeDefined();
  });

  it("each network's own callback address equals redirectUri()", () => {
    for (const id of NETWORK_IDS) {
      if (id === "bluesky") continue;
      expect(callbackAddresses(APP, id), id).toContain(redirectUri(APP, id));
    }
  });

  it("Meta lists both callbacks, one per network, for one shared app", () => {
    expect(callbackAddresses(APP, "facebook")).toEqual([
      redirectUri(APP, "facebook"),
      redirectUri(APP, "instagram"),
    ]);
    expect(callbackAddresses(APP, "instagram")).toEqual(callbackAddresses(APP, "facebook"));
    expect(setupGroupOf("facebook")).toBe("meta");
    expect(setupGroupOf("instagram")).toBe("meta");
    expect(guideFor("facebook").sharedWith).toEqual(["facebook", "instagram"]);
  });

  it("Bluesky needs no developer app and has no callback", () => {
    expect(setupGroupOf("bluesky")).toBeNull();
    expect(callbackAddresses(APP, "bluesky")).toEqual([]);
    expect(guideFor("bluesky").fields).toEqual([]);
    expect(words("bluesky")).toMatch(/App passwords/);
  });

  it("every developer-app guide has steps, two fields, a review note, a portal link and doc urls", () => {
    for (const id of NETWORK_IDS) {
      if (id === "bluesky") continue;
      const g = guideFor(id);
      expect(g.steps.length, id).toBeGreaterThan(2);
      expect(
        g.fields.map((f) => f.key),
        id,
      ).toEqual(["clientId", "clientSecret"]);
      expect(g.fields.find((f) => f.key === "clientSecret")!.secret).toBe(true);
      expect(g.fields.find((f) => f.key === "clientId")!.secret).toBe(false);
      expect(g.reviewNote.length).toBeGreaterThan(20);
      expect(g.portalUrl).toMatch(/^https:\/\//);
      expect(g.docUrls.length).toBeGreaterThan(0);
      for (const u of g.docUrls) expect(u).toMatch(/^https:\/\//);
    }
  });

  it("says one thing to know before starting, and never how long it takes", () => {
    for (const id of NETWORK_IDS) {
      expect(guideFor(id).fact.length, id).toBeGreaterThan(10);
      expect(guideFor(id).fact, id).not.toMatch(/minute|hour|\bday/i);
    }
    expect(guideFor("x").fact).toMatch(/charges/);
    expect(guideFor("linkedin").fact).toMatch(/reviews every request/);
    expect(guideFor("youtube").fact).toMatch(/private until/);
    expect(guideFor("instagram").fact).toBe(guideFor("facebook").fact);
  });

  it("names each network's permissions in plain words", () => {
    for (const id of NETWORK_IDS) expect(guideFor(id).permissionsNote.length, id).toBeGreaterThan(10);
  });

  it("names every permission the owner has to add by hand in Meta's dashboard", () => {
    const steps = words;
    for (const p of ["pages_manage_posts", "pages_read_engagement", "read_insights"])
      expect(steps("facebook"), p).toContain(p);
    for (const p of ["instagram_content_publish", "instagram_manage_insights"])
      expect(steps("instagram"), p).toContain(p);
    for (const p of ["threads_content_publish", "threads_manage_insights"])
      expect(steps("threads"), p).toContain(p);
  });

  it("describes what the portals ask for now: Meta's use cases, X's console and pay per use", () => {
    const meta = words("facebook");
    expect(meta).toContain("Manage everything on your Page");
    expect(meta).not.toMatch(/Business type/);
    expect(words("instagram")).toContain("API setup with Facebook Login");
    expect(words("threads")).toContain("Access the Threads API");
    expect(guideFor("x").portalUrl).toBe("https://console.x.com");
    expect(words("x")).not.toMatch(/\bplan\b/i);
  });

  it("LinkedIn: the owner says what the app can do, and each kind has its own steps", () => {
    const g = guideFor("linkedin");
    expect(g.choice!.saved).toBe(true);
    expect(g.choice!.options.map((o) => o.value)).toEqual(["profile", "pages"]);
    const profile = JSON.stringify(stepsFor(g, "profile"));
    const pages = JSON.stringify(stepsFor(g, "pages"));
    expect(profile).toContain("Share on LinkedIn");
    expect(profile).not.toContain("Community Management API");
    expect(pages).toContain("Community Management API");
    expect(pages).toMatch(/no other product/);
    expect(pages).not.toContain("Share on LinkedIn");
  });

  it("Facebook offers Instagram as an extra; the Instagram guide has it from the start", () => {
    const has = (steps: unknown) => JSON.stringify(steps).includes("instagram_content_publish");
    const g = guideFor("facebook");
    expect(g.choice!.saved).toBe(false);
    expect(has(stepsFor(g, "facebook"))).toBe(false);
    expect(has(stepsFor(g, "instagram"))).toBe(true);
    expect(has(stepsFor(guideFor("instagram"), null))).toBe(true);
    expect(guideFor("instagram").choice).toBeUndefined();
    for (const id of ["x", "threads", "youtube", "bluesky"] as const)
      expect(guideFor(id).choice, id).toBeUndefined();
  });

  it("every kind of app shows the callback addresses once and ends with the values", () => {
    for (const id of NETWORK_IDS) {
      const g = guideFor(id);
      if (!g.group) continue;
      for (const kind of g.choice?.options.map((o) => o.value) ?? [null]) {
        const steps = stepsFor(g, kind);
        const label = `${id} ${kind}`;
        expect(
          steps.filter((s) => s.shows === "callbacks"),
          label,
        ).toHaveLength(1);
        expect(
          steps.filter((s) => s.shows === "values"),
          label,
        ).toHaveLength(1);
        expect(steps.at(-1)!.shows, label).toBe("values");
        expect(new Set(steps.map((s) => s.id)).size, label).toBe(steps.length);
      }
    }
  });

  it("has no dashes used as punctuation and no real email addresses", () => {
    const text = JSON.stringify(SETUP_GUIDES);
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/@[a-z0-9-]+\.(com|org|net)\b/i);
  });

  it("every guide url is recorded in docs/network-apis.md or docs/networks", () => {
    const recorded =
      readFileSync(resolve(root, "docs/network-apis.md"), "utf8") +
      readFileSync(resolve(root, "docs/network-setup-sources.md"), "utf8");
    for (const g of Object.values(SETUP_GUIDES))
      for (const u of [g.portalUrl, ...g.docUrls].filter(Boolean))
        expect(recorded, `${u} is not recorded`).toContain(u);
  });
});
