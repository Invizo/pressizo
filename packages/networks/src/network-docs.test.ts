import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NETWORK_IDS, NETWORK_NAMES, type NetworkId } from "./media-limits";
import { SETTING_NAMES } from "./accounts/config";

const root = resolve(__dirname, "../../..");
const configSource = readFileSync(resolve(root, "packages/core/src/config.ts"), "utf8");
const configNames = [...configSource.matchAll(/^\s{2}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]!);

/** Every environment variable each network's code reads (client settings, hosts, versions). */
const PREFIXES: Record<NetworkId, string[]> = {
  x: ["X_"],
  linkedin: ["LINKEDIN_"],
  bluesky: ["BLUESKY_"],
  facebook: ["META_"],
  instagram: ["META_"],
  threads: ["THREADS_"],
  youtube: ["GOOGLE_", "YOUTUBE_"],
};

const SCOPES: Record<NetworkId, string[]> = {
  x: ["tweet.read", "tweet.write", "users.read", "media.write", "offline.access"],
  linkedin: [
    "openid",
    "profile",
    "w_member_social",
    "r_basicprofile",
    "r_organization_social",
    "w_organization_social",
    "rw_organization_admin",
  ],
  bluesky: [],
  facebook: ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"],
  instagram: [
    "pages_show_list",
    "pages_read_engagement",
    "instagram_basic",
    "instagram_content_publish",
    "instagram_manage_insights",
  ],
  threads: ["threads_basic", "threads_content_publish", "threads_manage_insights"],
  youtube: ["youtube.upload", "youtube.readonly"],
};

const doc = (id: NetworkId) => {
  const file = resolve(root, "docs/networks", `${id}.md`);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
};

describe("per-network setup docs", () => {
  for (const id of NETWORK_IDS) {
    describe(id, () => {
      const text = doc(id);
      it("exists", () => expect(text.length).toBeGreaterThan(200));

      it("names every env var the network's code reads", () => {
        const names = configNames.filter((n) => PREFIXES[id].some((p) => n.startsWith(p)));
        expect(names.length).toBeGreaterThan(0);
        for (const n of SETTING_NAMES[id]) expect(names).toContain(n);
        for (const n of names) expect(text, `${id}.md misses ${n}`).toContain("`" + n + "`");
      });

      it("gives the exact redirect URL or says there is none", () => {
        if (id === "bluesky") expect(text).toMatch(/no redirect/i);
        else expect(text).toContain(`https://studio.example.com/api/accounts/callback/${id}`);
      });

      it("lists every scope the connect flow asks for", () => {
        for (const s of SCOPES[id]) expect(text, `${id}.md misses scope ${s}`).toContain(s);
      });

      it("starts with where to set it up in the Studio, and calls the environment an override", () => {
        const intro = text.split("\n## ")[0]!;
        if (id === "bluesky") {
          expect(intro).toMatch(/Accounts/);
          expect(intro).toMatch(/no developer app/i);
          return;
        }
        expect(intro).toContain("Accounts");
        expect(intro).toContain(`Set up ${NETWORK_NAMES[id]}`);
        expect(intro).toMatch(/override/i);
      });

      it("never says the old 'Not set up on this server'", () => {
        expect(text).not.toContain("Not set up on this server");
      });

      it("has a review section and no dashes used as punctuation", () => {
        expect(text).toMatch(/^## Review/m);
        expect(text).not.toMatch(/[\u2013\u2014]/);
        expect(text).not.toMatch(/@[a-z0-9-]+\.(com|org|net)\b/i);
      });
    });
  }
});
