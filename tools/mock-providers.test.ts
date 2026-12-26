import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("the mock servers belong to the automated tests", () => {
  it.each(["compose.yaml", "compose.prod.yaml", ".env.example", "tools/studio.sh"])(
    "%s does not use them",
    (file) => {
      const text = read(file);
      expect(text).not.toMatch(/4010/);
      expect(text).not.toMatch(/\bmocks\b/);
      expect(text).not.toMatch(/\bmock-[a-z]/);
      expect(text).not.toMatch(/MOCK_PROVIDERS/);
    },
  );

  it("compose.test.yaml turns them on", () => {
    expect(read("compose.test.yaml")).toMatch(/^ {2}MOCK_PROVIDERS: "1"/m);
  });
});
