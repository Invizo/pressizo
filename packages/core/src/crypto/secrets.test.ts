import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSecretBox, SecretDecryptError } from "./secrets";

const key1 = randomBytes(32);
const key2 = randomBytes(32);

describe("secret box", () => {
  it("round-trips a secret", () => {
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    const sealed = box.encrypt("refresh-token-value");
    expect(sealed).not.toContain("refresh-token-value");
    expect(box.decrypt(sealed)).toBe("refresh-token-value");
  });

  it("uses a fresh nonce for every encryption", () => {
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    expect(box.encrypt("same")).not.toBe(box.encrypt("same"));
  });

  it("records the key version and still opens values sealed with an older key", () => {
    const old = createSecretBox({ current: 1, keys: { 1: key1 } });
    const sealed = old.encrypt("old secret");
    expect(sealed.startsWith("v1:")).toBe(true);
    const rotated = createSecretBox({ current: 2, keys: { 1: key1, 2: key2 } });
    expect(rotated.decrypt(sealed)).toBe("old secret");
    expect(rotated.encrypt("new").startsWith("v2:")).toBe(true);
    expect(rotated.needsRotation(sealed)).toBe(true);
  });

  it("detects tampering with the ciphertext", () => {
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    const [version, nonce, data, tag] = box.encrypt("value").split(":");
    const bytes = Buffer.from(data!, "base64url");
    bytes[0] = bytes[0]! ^ 1;
    const tampered = [version, nonce, bytes.toString("base64url"), tag].join(":");
    expect(() => box.decrypt(tampered)).toThrow(SecretDecryptError);
  });

  it("detects a swapped authentication tag", () => {
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    const a = box.encrypt("a").split(":");
    const b = box.encrypt("b").split(":");
    expect(() => box.decrypt([a[0], a[1], a[2], b[3]].join(":"))).toThrow(SecretDecryptError);
  });

  it("fails with the wrong key", () => {
    const sealed = createSecretBox({ current: 1, keys: { 1: key1 } }).encrypt("value");
    const other = createSecretBox({ current: 1, keys: { 1: key2 } });
    expect(() => other.decrypt(sealed)).toThrow(SecretDecryptError);
  });

  it("fails for an unknown key version without revealing the value", () => {
    const sealed = createSecretBox({ current: 3, keys: { 3: key1 } }).encrypt("value");
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    expect(() => box.decrypt(sealed)).toThrow(/key version 3/);
  });

  it("rejects malformed input and keys that are not 32 bytes", () => {
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    expect(() => box.decrypt("not-sealed")).toThrow(SecretDecryptError);
    expect(() => createSecretBox({ current: 1, keys: { 1: randomBytes(16) } })).toThrow(/32 bytes/);
    expect(() => createSecretBox({ current: 2, keys: { 1: key1 } })).toThrow(/current key/);
  });

  it("encrypts and decrypts JSON credentials", () => {
    const box = createSecretBox({ current: 1, keys: { 1: key1 } });
    const creds = { accessToken: "a", refreshToken: "r", expiresAt: 1 };
    expect(box.decryptJson(box.encryptJson(creds))).toEqual(creds);
  });
});

describe("keyRingFromConfig", () => {
  it("adds the previous key one version below the current one", async () => {
    const { keyRingFromConfig } = await import("./secrets");
    const sealedOld = createSecretBox({ current: 1, keys: { 1: key1 } }).encrypt("kept");
    const ring = keyRingFromConfig({
      ENCRYPTION_KEY: key2,
      ENCRYPTION_KEY_VERSION: 2,
      ENCRYPTION_KEY_PREVIOUS: key1,
    });
    expect(createSecretBox(ring).decrypt(sealedOld)).toBe("kept");
  });
});
