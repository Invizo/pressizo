import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("a browser on this computer reaches the Studio's own storage", () => {
  // A picture is loaded from S3_PUBLIC_ENDPOINT. When no port of the Studio's storage stands there, another project's
  // storage may answer instead, and every picture is broken.
  it("signs links for the port that compose.yaml publishes", () => {
    expect(read("compose.yaml")).toMatch(/"127\.0\.0\.1:\$\{STORAGE_PORT:[^}]*\}:9000"/);
    expect(read("tools/studio.sh")).toContain("storage_port=$(value STORAGE_PORT)");
    expect(read("tools/studio.sh")).toContain(
      'S3_PUBLIC_ENDPOINT="${own_files:-http://localhost:$storage_port}"',
    );
  });
});
