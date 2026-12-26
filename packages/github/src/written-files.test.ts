import { readFileSync } from "node:fs";
import path from "node:path";
import { REGISTRY_SITE } from "@studio/core/testing/site";
import { expect, it } from "vitest";
import { SAMPLES } from "./fixtures/written/samples";
import { serializePost } from "./frontmatter";

/**
 * Recorded before the writer learned about other sites. An installation in use must write the same bytes after an
 * update, or every post would show a change that nobody made. Do not record these files again to make this pass.
 */
it.each(Object.keys(SAMPLES))("writes %s as it always did", (name) => {
  const before = readFileSync(path.join(import.meta.dirname, "fixtures/written", `${name}.txt`), "utf8");
  expect(serializePost(SAMPLES[name]!, REGISTRY_SITE)).toBe(before);
});
