import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildCommitMessage, coAuthorTrailer, gitBlobSha } from "./commit";

describe("commit message", () => {
  it("names the action and the post and credits the member as co-author", () => {
    const message = buildCommitMessage({
      action: "Add",
      title: "Sync stock levels",
      app: "gridora",
      coAuthor: { name: "Writer One", email: "writer@example.com" },
    });
    expect(message).toBe(
      'Add post "Sync stock levels" (gridora)\n\nCo-authored-by: Writer One <writer@example.com>',
    );
  });

  it("keeps the first line short and free of line breaks", () => {
    const message = buildCommitMessage({
      action: "Update",
      title: `A very long title\nwith a break ${"x".repeat(200)}`,
      app: "gridora",
      coAuthor: { name: "W", email: "w@example.com" },
    });
    const first = message.split("\n")[0]!;
    expect(first.length).toBeLessThanOrEqual(100);
    expect(first).not.toContain("x".repeat(100));
  });

  it("cannot be used to add trailers or headers through a name", () => {
    const trailer = coAuthorTrailer({
      name: "Eve\nCo-authored-by: Mallory <m@example.com>",
      email: "eve@example.com>\nX: y",
    });
    expect(trailer.split("\n")).toHaveLength(1);
    expect(trailer).toMatch(/^Co-authored-by: [^<>]+ <[^<>\s]+>$/);
  });

  it("falls back to the part of the address before @ when the member has no name", () => {
    expect(coAuthorTrailer({ name: "  ", email: "pat@example.com" })).toBe(
      "Co-authored-by: pat <pat@example.com>",
    );
  });
});

describe("blob sha", () => {
  it("is the Git object hash, so a saved file's version can be remembered without asking GitHub", () => {
    const text = "hello\n";
    const expected = createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex");
    expect(gitBlobSha(text)).toBe(expected);
    expect(gitBlobSha(text)).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    expect(gitBlobSha(Buffer.from(text))).toBe(expected);
  });
});
