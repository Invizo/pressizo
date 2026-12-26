import { afterAll, describe, expect, it } from "vitest";
import { testStorageConfig } from "../testing/env";
import { createStorage } from "./storage";

const cfg = testStorageConfig();
const store = createStorage(cfg);

afterAll(async () => {
  await store.remove("a/one.txt").catch(() => {});
});

describe("object storage", () => {
  it("creates the bucket, stores, reads and removes an object", async () => {
    await store.put("a/one.txt", Buffer.from("hello"), "text/plain");
    expect((await store.get("a/one.txt")).toString()).toBe("hello");
    await store.remove("a/one.txt");
    await expect(store.get("a/one.txt")).rejects.toThrow();
  });

  it("serves through a signed link that works now and stops working after it expires", async () => {
    await store.put("a/one.txt", Buffer.from("secret picture"), "text/plain");
    const fresh = await store.signedUrl("a/one.txt", { expiresInSeconds: 300 });
    const ok = await fetch(fresh);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("secret picture");

    // A link made 10 minutes ago for 5 minutes is past its end.
    const old = await store.signedUrl("a/one.txt", {
      expiresInSeconds: 300,
      signingDate: new Date(Date.now() - 10 * 60_000),
    });
    expect((await fetch(old)).status).toBe(403);

    // The same object without a signature is not readable.
    const bare = new URL(fresh);
    expect((await fetch(`${bare.origin}${bare.pathname}`)).status).toBe(403);
  });

  it("states the lifetime in the link and refuses lifetimes over an hour", async () => {
    const url = new URL(await store.signedUrl("a/one.txt", { expiresInSeconds: 900 }));
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    await expect(store.signedUrl("a/one.txt", { expiresInSeconds: 7200 })).rejects.toThrow(/at most/);
  });

  it("sends images that can run code as a download", async () => {
    await store.put("a/pic.svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml");
    const res = await fetch(
      await store.signedUrl("a/pic.svg", { expiresInSeconds: 60, fileName: "pic.svg" }),
    );
    expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    await store.remove("a/pic.svg");
  });
});
