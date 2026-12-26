import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfigName, parseRegistry } from "./discovery";

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

describe("registry parsing", () => {
  it("reads the apps in the order of the list, not of the imports", () => {
    expect(parseRegistry(fixture("registry.site.txt"))).toEqual({
      ok: true,
      slugs: ["gridora", "odoosync", "fraudguard", "invizoai"],
    });
  });

  it("maps the names used in the list back to the folders they were imported from", () => {
    const text = `import { config as shop } from "./gridora/config";
import { config as sync } from './odoosync/config';
export const appConfigs: AppConfig[] = [sync, shop].map(validateAppConfig);`;
    expect(parseRegistry(text)).toEqual({ ok: true, slugs: ["odoosync", "gridora"] });
  });

  it("ignores an app that is imported but not in the list, and commented out lines", () => {
    const text = `import { config as a } from "./a/config";
// import { config as b } from "./b/config";
import { config as c } from "./c/config";
export const appConfigs = [a /* , c */].map(validateAppConfig);`;
    expect(parseRegistry(text)).toEqual({ ok: true, slugs: ["a"] });
  });

  it("reports a registry that cannot be read instead of guessing", () => {
    const broken = parseRegistry(fixture("registry.broken.txt"));
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.error).toMatch(/registry/i);
    expect(parseRegistry("").ok).toBe(false);
    expect(parseRegistry("export const x = 1;").ok).toBe(false);
  });

  it("reports a name in the list that is not imported", () => {
    const r = parseRegistry(
      `import { config as a } from "./a/config";\nexport const appConfigs = [a, ghost].map(v);`,
    );
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("ghost");
  });

  it("rejects folder names that are not safe slugs", () => {
    const r = parseRegistry(
      `import { config as a } from "./../etc/config";\nexport const appConfigs = [a].map(v);`,
    );
    expect(r.ok).toBe(false);
  });
});

describe("config name", () => {
  it("takes the top level name, not one nested in company or a comment", () => {
    expect(parseConfigName(fixture("config.with-nested-name.txt"))).toBe("Gridora");
    expect(parseConfigName(fixture("config.name-after-nested.txt"))).toBe("Right One");
  });
  it("is null when there is no readable name", () => {
    expect(parseConfigName("export const config = { slug: 'x' };")).toBeNull();
    expect(parseConfigName("not typescript at all {{{")).toBeNull();
    expect(parseConfigName('export const config = { name: "" };')).toBeNull();
  });
});
