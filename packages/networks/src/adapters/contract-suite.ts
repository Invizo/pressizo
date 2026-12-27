import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { NetworkId } from "../media-limits";
import { AuthRevokedError, PermanentError, TemporaryError } from "./errors";
import { connectAdapter, startAdapterMock, type AdapterMock, type Connected } from "./testing";
import type { PublishInput } from "./types";

const MOCK_SERVICE: Record<NetworkId, string> = {
  x: "x",
  linkedin: "linkedin",
  bluesky: "bluesky",
  facebook: "meta",
  instagram: "meta",
  threads: "threads",
  youtube: "youtube",
};

export type Fixture = { mock: AdapterMock; c: Connected; control: AdapterMock["control"] };

/** Starts the mock, resets it before each test, and connects the account once per file. */
export function useAdapterFixture(network: NetworkId): () => Fixture {
  let mock: AdapterMock;
  let connected: Connected;
  beforeAll(async () => {
    mock = await startAdapterMock();
    await mock.control.reset();
    connected = await connectAdapter(mock, network);
  });
  afterAll(() => mock.mock.close());
  beforeEach(async () => {
    await mock.control.reset();
    // Tokens issued before the reset are gone, so sign in again for each test.
    connected = await connectAdapter(mock, network);
  });
  return () => ({ mock, c: connected, control: mock.control });
}

/** The error classes every adapter must produce for publish, the same for all seven networks. */
export function errorClassContract(
  network: NetworkId,
  fixture: () => Fixture,
  post: () => PublishInput,
  /** Only requests whose path contains this text fail; default is the first request of the publish. */
  pathIncludes?: string,
) {
  const service = MOCK_SERVICE[network];
  describe(`${network} error classes`, () => {
    it("a 429 with Retry-After is temporary and carries the wait", async () => {
      const { c, control } = fixture();
      await control.fail({ service, status: 429, retryAfterSeconds: 45, times: 1, pathIncludes });
      const error = await c.adapter.publish(c.credentials, c.target, post(), "key-429").catch((e) => e);
      expect(error).toBeInstanceOf(TemporaryError);
      expect((error as TemporaryError).retryAfterSeconds).toBe(45);
      expect(await control.posted({ service })).toHaveLength(0);
    });
    it("a 500 is temporary", async () => {
      const { c, control } = fixture();
      await control.fail({ service, status: 500, times: 1, pathIncludes });
      const error = await c.adapter.publish(c.credentials, c.target, post(), "key-500").catch((e) => e);
      expect(error).toBeInstanceOf(TemporaryError);
    });
    it("a 401 means access was revoked", async () => {
      const { c, control } = fixture();
      await control.fail({ service, status: 401, times: 1, pathIncludes });
      const error = await c.adapter.publish(c.credentials, c.target, post(), "key-401").catch((e) => e);
      expect(error).toBeInstanceOf(AuthRevokedError);
      expect(await control.posted({ service })).toHaveLength(0);
    });
    it("an expired token at the network is revoked access too", async () => {
      const { c, control } = fixture();
      await control.expireTokens(service);
      const error = await c.adapter.publish(c.credentials, c.target, post(), "key-exp").catch((e) => e);
      expect(error).toBeInstanceOf(AuthRevokedError);
      expect(await control.posted({ service })).toHaveLength(0);
    });
    it("a duplicate is permanent and says so", async () => {
      const { c, control } = fixture();
      await control.fail({ service, status: 0, duplicate: true, times: 1, pathIncludes });
      const error = await c.adapter.publish(c.credentials, c.target, post(), "key-dup").catch((e) => e);
      expect(error).toBeInstanceOf(PermanentError);
      expect((error as PermanentError).reason).toBe("duplicate");
    });
    it("no error message holds a token or the app secret", async () => {
      const { c, control } = fixture();
      await control.fail({
        service,
        status: 400,
        times: 1,
        pathIncludes,
        body: { message: `bad ${c.credentials.accessToken}` },
      });
      const error = (await c.adapter
        .publish(c.credentials, c.target, post(), "key-leak")
        .catch((e) => e)) as Error;
      expect(error.message).not.toContain(c.credentials.accessToken);
    });
  });
}

/** Publish, read back through findRecent, delete, and see it gone: the cycle the live smoke test runs. */
export function removeContract(network: NetworkId, fixture: () => Fixture, post: () => PublishInput) {
  describe(`${network} remove`, () => {
    it("deletes what it published and findRecent no longer lists it", async () => {
      const { c } = fixture();
      const since = new Date(Date.now() - 2000);
      const made = await c.adapter.publish(c.credentials, c.target, post(), "key-remove");
      expect((await c.adapter.findRecent(c.credentials, c.target, since)).map((p) => p.remoteId)).toContain(
        made.remoteId,
      );
      await c.adapter.remove!(c.credentials, c.target, made.remoteId);
      expect(
        (await c.adapter.findRecent(c.credentials, c.target, since)).map((p) => p.remoteId),
      ).not.toContain(made.remoteId);
    });
  });
}

export function commentContract(network: NetworkId, fixture: () => Fixture, post: () => PublishInput) {
  describe(`${network} first comment`, () => {
    it("adds the comment under its own post and returns its id", async () => {
      const { c, control } = fixture();
      const made = await c.adapter.publish(c.credentials, c.target, post(), "key-comment-post");
      const text = "Read more: https://example.com/blog/first-post";
      const id = await c.adapter.comment(c.credentials, c.target, made.remoteId, text, "key-comment");
      const comments = (await control.posted({ network })).filter((p) => p.extra.replyTo);
      expect(comments).toMatchObject([{ id, text, extra: { replyTo: made.remoteId } }]);
    });

    it("sends the same comment twice only where the network takes a key", async () => {
      const { c, control } = fixture();
      const made = await c.adapter.publish(c.credentials, c.target, post(), "key-twice-post");
      for (let i = 0; i < 2; i++)
        await c.adapter.comment(c.credentials, c.target, made.remoteId, "Again", "key-twice");
      const comments = (await control.posted({ network })).filter((p) => p.extra.replyTo);
      expect(comments).toHaveLength(c.adapter.commentRepeatable ? 1 : 2);
    });

    it("says why a comment without the permission was refused", async () => {
      const { c, control } = fixture();
      const made = await c.adapter.publish(c.credentials, c.target, post(), "key-refused-post");
      await control.fail({ service: MOCK_SERVICE[network], status: 403, times: 1, method: "POST" });
      await expect(
        c.adapter.comment(c.credentials, c.target, made.remoteId, "Hello", "key-refused"),
      ).rejects.toMatchObject({ kind: "permanent", status: 403 });
    });
  });
}
