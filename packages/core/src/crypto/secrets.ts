import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for stored secrets (network tokens, app passwords).
 * Sealed form: `v<keyVersion>:<nonce>:<ciphertext>:<tag>`, each part base64url.
 * The key version lets a new key be added while values sealed with the old one still open.
 */
export class SecretDecryptError extends Error {
  constructor(reason: string) {
    super(`Could not decrypt stored secret: ${reason}`);
    this.name = "SecretDecryptError";
  }
}

export type KeyRing = { current: number; keys: Record<number, Buffer> };

export type SecretBox = {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
  encryptJson(value: unknown): string;
  decryptJson<T = unknown>(sealed: string): T;
  needsRotation(sealed: string): boolean;
};

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SEALED = /^v(\d+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]*):([A-Za-z0-9_-]+)$/;

export function createSecretBox(ring: KeyRing): SecretBox {
  for (const [version, key] of Object.entries(ring.keys)) {
    if (key.length !== 32) throw new Error(`Encryption key version ${version} must be 32 bytes`);
  }
  const currentKey = ring.keys[ring.current];
  if (!currentKey) throw new Error(`The current key version ${ring.current} is not in the key ring`);

  const aad = (version: number) => Buffer.from(`studio-secret-v${version}`);

  function encrypt(plain: string): string {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", currentKey!, nonce);
    cipher.setAAD(aad(ring.current));
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      `v${ring.current}`,
      nonce.toString("base64url"),
      data.toString("base64url"),
      tag.toString("base64url"),
    ].join(":");
  }

  function parse(sealed: string): { version: number; nonce: Buffer; data: Buffer; tag: Buffer } {
    const match = SEALED.exec(sealed);
    if (!match) throw new SecretDecryptError("not a sealed value");
    const nonce = Buffer.from(match[2]!, "base64url");
    const tag = Buffer.from(match[4]!, "base64url");
    if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES)
      throw new SecretDecryptError("not a sealed value");
    return { version: Number(match[1]), nonce, data: Buffer.from(match[3]!, "base64url"), tag };
  }

  function decrypt(sealed: string): string {
    const { version, nonce, data, tag } = parse(sealed);
    const key = ring.keys[version];
    if (!key) throw new SecretDecryptError(`key version ${version} is not configured`);
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, nonce);
      decipher.setAAD(aad(version));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch {
      throw new SecretDecryptError("wrong key or the value was changed");
    }
  }

  return {
    encrypt,
    decrypt,
    encryptJson: (value) => encrypt(JSON.stringify(value)),
    decryptJson: <T>(sealed: string) => JSON.parse(decrypt(sealed)) as T,
    needsRotation: (sealed) => parse(sealed).version !== ring.current,
  };
}

/** The key ring from config: the current key, plus the previous key (one version lower) while rotating. */
export function keyRingFromConfig(cfg: {
  ENCRYPTION_KEY: Buffer;
  ENCRYPTION_KEY_VERSION: number;
  ENCRYPTION_KEY_PREVIOUS?: Buffer | undefined;
}): KeyRing {
  const keys: Record<number, Buffer> = { [cfg.ENCRYPTION_KEY_VERSION]: cfg.ENCRYPTION_KEY };
  if (cfg.ENCRYPTION_KEY_PREVIOUS && cfg.ENCRYPTION_KEY_VERSION > 1) {
    keys[cfg.ENCRYPTION_KEY_VERSION - 1] = cfg.ENCRYPTION_KEY_PREVIOUS;
  }
  return { current: cfg.ENCRYPTION_KEY_VERSION, keys };
}
