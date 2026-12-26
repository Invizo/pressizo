import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OWNER_ACTION_SECTIONS, ownerActionsPointer } from "./owner-actions";
import { GITHUB_MESSAGES } from "../../github/src/messages";
import { accountsText } from "../../../apps/web/src/lib/accounts-text";
import { homeText } from "../../../apps/web/src/lib/home-text";
import { integrationsText } from "../../../apps/web/src/lib/integrations-text";

const doc = readFileSync(join(import.meta.dirname, "../../../docs/owner-actions.md"), "utf8");
const headings = doc
  .split("\n")
  .filter((l) => l.startsWith("## "))
  .map((l) => l.slice(3).trim());

describe("docs/owner-actions.md", () => {
  it("has a section for every place the Studio sends the owner to", () => {
    for (const title of Object.values(OWNER_ACTION_SECTIONS)) expect(headings, title).toContain(title);
  });

  it("is pointed to by every 'not set up' or 'not connected' state in the Studio", () => {
    const states = [
      GITHUB_MESSAGES.notConfigured,
      integrationsText.notConfiguredBody,
      accountsText.sourceServerBody,
      homeText.trafficSetupRestart,
    ];
    for (const text of states) expect(text).toMatch(/docs\/owner-actions\.md, section "[^"]+"/);
    expect(states[0]).toContain(ownerActionsPointer("github"));
    expect(states[2]).toContain(ownerActionsPointer("networks"));
    expect(states[3]).toContain(ownerActionsPointer("traffic"));
  });

  it("leads with the two buttons and keeps the environment route as optional", () => {
    const section = doc.slice(doc.indexOf("## The GitHub App"), doc.indexOf("## Network developer apps"));
    expect(section).toContain("Create the Studio's App");
    expect(section).toContain("Connect GitHub");
    expect(section.indexOf("Connect GitHub")).toBeLessThan(section.indexOf("GITHUB_"));
    expect(section).toMatch(/optional/i);
    expect(section).toContain("Set by the server");
    const deploy = readFileSync(join(import.meta.dirname, "../../../docs/deploy-coolify.md"), "utf8");
    const five = deploy.slice(deploy.indexOf("## 5. GitHub App"), deploy.indexOf("## 6. Social network"));
    expect(five.indexOf("Create the Studio's App")).toBeGreaterThan(-1);
    expect(five.indexOf("Create the Studio's App")).toBeLessThan(five.indexOf("GITHUB_APP_ID"));
    expect(five).toMatch(/optional/i);
  });

  it("tells every GitHub not-set-up message to use the first step, then points to the section", () => {
    for (const text of [GITHUB_MESSAGES.notConfigured, integrationsText.createOwnerOnly]) {
      expect(text).toContain("Create the Studio's App");
    }
    expect(GITHUB_MESSAGES.notConfigured).toContain(ownerActionsPointer("github"));
    expect(GITHUB_MESSAGES.notConfigured).toContain("GITHUB_APP_*");
    expect(integrationsText.notConfiguredBody).toContain(ownerActionsPointer("github"));
  });

  it("Network developer apps points to the visual setup first and keeps the environment as an override", () => {
    const start = doc.indexOf("## Network developer apps");
    const end = doc.indexOf("\n## ", start + 1);
    const section = doc.slice(start, end);
    expect(section).toContain("Accounts");
    expect(section).toContain("Set up");
    expect(section).toMatch(/override/i);
    expect(section).toContain("Set by the server");
    expect(section).not.toContain("Not set up on this server");
  });

  it("no network state tells anyone to edit environment variables", () => {
    for (const text of [
      accountsText.leadSetup,
      accountsText.leadAsk,
      accountsText.setupNeededSteps(3),
      accountsText.setupNeededMember("X"),
      accountsText.setupNeeded,
    ]) {
      expect(text).not.toMatch(/environment|server settings|[A-Z]{2,}_[A-Z_]+/);
      expect(text).not.toContain("Not set up on this server");
    }
  });

  it("explains AI writing help: each person's own key, the optional model setting, what is sent", () => {
    const start = doc.indexOf("## AI writing help");
    const section = doc.slice(start, doc.indexOf("\n## ", start + 5));
    for (const word of ["own key", "AI_MODEL", "OPENAI_API_URL", "Settings", "Use AI writing help", "Send"])
      expect(section, word).toContain(word);
    expect(ownerActionsPointer("ai")).toContain('section "AI writing help"');
    expect(headings).toContain("AI writing help");
  });

  it("names what the build cannot do for the owner", () => {
    for (const word of [
      "ENCRYPTION_KEY",
      "TRUST_PROXY",
      "OWNER_EMAIL",
      "SMTP",
      "studio.example.com",
      "Coolify",
      "LIVE_",
      "review",
    ])
      expect(doc, word).toContain(word);
  });
});
