import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { members } from "../db/schema";
import type { ObjectStore } from "../media/storage";
import { jpegWithGps } from "../media/testing";
import { LIMITS } from "../rate-limit/limiter";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import {
  handleConfirmRegistration,
  handlePasswordSignIn,
  handleRegister,
  handleRequestReset,
  handleResetPassword,
} from "./account-http";
import { SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { handleRemovePicture, handleSetPicture, PICTURE_MAX_BYTES, pictureResponse } from "./picture";
import { savePassword } from "./passwords";
import { createSession, lookupSession } from "./sessions";

const OWNER = "owner@example.com";
const PASSWORD = "seven quiet green boats";

describe("account routes", () => {
  let fx: AuthFixture;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${fx.deps.appUrl}/api/auth/x`, {
      method: "POST",
      headers: { origin: fx.deps.appUrl, "x-forwarded-for": "203.0.113.7", ...headers },
      body: JSON.stringify(body),
    });

  it("refuses another site on every public route", async () => {
    const handlers = [
      handlePasswordSignIn,
      handleRegister,
      handleConfirmRegistration,
      handleRequestReset,
      handleResetPassword,
    ];
    for (const handler of handlers) {
      const response = await handler(fx.deps, post({ email: OWNER }, { origin: "https://evil.example.net" }));
      expect(response.status).toBe(403);
    }
    expect(fx.mailer.sent).toHaveLength(0);
  });

  it("a password sets the session cookie; a wrong one sets none", async () => {
    await savePassword(fx.deps, { id: fx.ownerId, email: OWNER, name: "" }, PASSWORD, { ip: null });
    const bad = await handlePasswordSignIn(fx.deps, post({ email: OWNER, password: "not the password" }));
    expect(bad.status).toBe(401);
    expect(bad.headers.get("set-cookie")).toBeNull();
    const good = await handlePasswordSignIn(fx.deps, post({ email: OWNER, password: PASSWORD }));
    expect(good.status).toBe(200);
    expect(good.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=.*HttpOnly`));
    expect(await good.text()).toBe('{"ok":true}');
  });

  it("registering and asking for a reset answer a member and a stranger byte for byte alike", async () => {
    for (const handler of [handleRegister, handleRequestReset]) {
      const answers = await Promise.all(
        [OWNER, "nobody@example.com"].map(async (email) => {
          const response = await handler(fx.deps, post({ name: "Nia", email, password: PASSWORD }));
          return [response.status, await response.text()];
        }),
      );
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[0]![0]).toBe(200);
    }
  });

  it("one network address can create only so many accounts an hour", async () => {
    const statuses: number[] = [];
    for (let i = 0; i <= LIMITS.registerIp.limit; i++) {
      statuses.push((await handleRegister(fx.deps, post({ email: "bad" }))).status);
    }
    expect(statuses.at(-2)).toBe(400);
    expect(statuses.at(-1)).toBe(429);
  });

  it("refuses a body that is not an object", async () => {
    expect((await handlePasswordSignIn(fx.deps, post(["x"]))).status).toBe(400);
  });

  describe("profile picture", () => {
    const files = new Map<string, Buffer>();
    const store = {
      put: async (key: string, bytes: Buffer) => void files.set(key, bytes),
      get: async (key: string) => {
        const found = files.get(key);
        if (!found) throw new Error("missing");
        return found;
      },
      remove: async (key: string) => void files.delete(key),
    } as unknown as ObjectStore;
    beforeEach(() => files.clear());

    const send = async (handler: typeof handleSetPicture, bytes: Buffer, csrf = true) => {
      const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
      const { session } = (await lookupSession(fx.deps, token))!;
      return handler(
        fx.deps,
        store,
        new Request(`${fx.deps.appUrl}/api/account/picture`, {
          method: "POST",
          headers: {
            origin: fx.deps.appUrl,
            cookie: `${SESSION_COOKIE}=${token}`,
            "x-csrf-token": csrf ? csrfTokenFor(session.csrfSecret) : "wrong",
          },
          body: new Uint8Array(bytes),
        }),
      );
    };
    const key = async () => (await fx.db.select().from(members).where(eq(members.id, fx.ownerId)))[0]!.image;

    it("is kept as a small square without camera data; a new one replaces the file", async () => {
      const response = await send(handleSetPicture, await jpegWithGps(640, 480));
      expect(response.status).toBe(200);
      const first = (await key())!;
      const stored = await sharp(files.get(first)!).metadata();
      expect(stored).toMatchObject({ format: "webp", width: 256, height: 256 });
      expect(stored.exif).toBeUndefined();
      const served = await pictureResponse(store, first);
      expect(served.headers.get("content-type")).toBe("image/webp");

      await send(handleSetPicture, await jpegWithGps(64, 64));
      expect(await key()).not.toBe(first);
      expect([...files.keys()]).toEqual([await key()]);

      expect((await send(handleRemovePicture, Buffer.alloc(0))).status).toBe(200);
      expect(await key()).toBeNull();
      expect(files.size).toBe(0);
      expect((await pictureResponse(store, null)).status).toBe(404);
    });

    it("refuses other files, broken pictures, files that are too large and requests without the token", async () => {
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const broken = (await jpegWithGps(64, 64)).subarray(0, 300);
      expect((await send(handleSetPicture, svg)).status).toBe(415);
      expect((await send(handleSetPicture, Buffer.from("hello"))).status).toBe(415);
      expect((await send(handleSetPicture, broken)).status).toBe(400);
      expect((await send(handleSetPicture, Buffer.alloc(PICTURE_MAX_BYTES + 1))).status).toBe(413);
      expect((await send(handleSetPicture, await jpegWithGps(), false)).status).toBe(403);
      expect(files.size).toBe(0);
      expect(await key()).toBeNull();
    });
  });
});
