import type { SecretBox } from "@studio/core/crypto/secrets";
import type { Credentials } from "./types";

export const sealCredentials = (box: SecretBox, credentials: Credentials): string =>
  box.encryptJson(credentials);

export const openCredentials = (box: SecretBox, sealed: string): Credentials =>
  box.decryptJson<Credentials>(sealed);
