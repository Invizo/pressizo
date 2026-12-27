import { clientIp } from "@studio/core/auth/http";
import type { AiDeps } from "@studio/core/ai/connection";
import { aiDepsFrom } from "@studio/core/ai/deps";
import { config } from "@studio/core/config";
import { createSecretBox, keyRingFromConfig, type SecretBox } from "@studio/core/crypto/secrets";
import { db } from "@studio/core/db/client";
import { authDeps } from "./auth";

let box: SecretBox | undefined;

/** The AI code's view of this process: database, and from the environment the encryption key, the providers' addresses and AI_MODEL. */
export function aiDeps(): AiDeps {
  const cfg = config();
  box ??= createSecretBox(keyRingFromConfig(cfg));
  return aiDepsFrom(cfg, db(), box);
}

export const requestIp = (request: Request): string | null =>
  clientIp(request.headers, authDeps().trustProxy);
