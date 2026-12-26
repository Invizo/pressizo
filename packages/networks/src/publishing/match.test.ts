import { describe, expect, it } from "vitest";
import { matchRecent } from "./deliver";

const post = (remoteId: string, text: string) => ({
  remoteId,
  url: null,
  text,
  createdAt: "2027-01-10T09:00:00Z",
});

describe("matching a crashed send to the network's recent posts", () => {
  it("matches on the start of the text, ignoring case, punctuation and the link the adapter added", () => {
    const recent = [
      post("1", "Something else entirely"),
      post("2", "Release notes are up! https://example.com/r"),
    ];
    expect(matchRecent(recent, { text: "release notes are up" }, new Set())?.remoteId).toBe("2");
  });
  it("never matches a post another delivery already owns", () => {
    const recent = [post("2", "Release notes are up")];
    expect(matchRecent(recent, { text: "Release notes are up" }, new Set(["2"]))).toBeNull();
  });
  it("accepts a single new post when there is no text, and none when it is ambiguous", () => {
    expect(matchRecent([post("1", "x")], { text: "" }, new Set())?.remoteId).toBe("1");
    expect(matchRecent([post("1", "x"), post("2", "y")], { text: "" }, new Set())).toBeNull();
  });
  it("matches a YouTube upload by its title", () => {
    expect(matchRecent([post("v1", "My title")], { text: "", title: "My title" }, new Set())?.remoteId).toBe(
      "v1",
    );
  });
});
