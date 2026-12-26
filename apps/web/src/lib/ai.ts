import { clientIp } from "@studio/core/auth/http";
import { createAiProviders } from "@studio/core/ai/providers";
import type { AiDeps } from "@studio/core/ai/connection";
import { config } from "@studio/core/config";
import { createSecretBox, keyRingFromConfig, type SecretBox } from "@studio/core/crypto/secrets";
import { db } from "@studio/core/db/client";
import { authDeps } from "./auth";

let box: SecretBox | undefined;

/** The AI code's view of this process: database, and from the environment the encryption key, the providers' addresses and AI_MODEL. */
export function aiDeps(): AiDeps {
  const cfg = config();
  box ??= createSecretBox(keyRingFromConfig(cfg));
  const providers = createAiProviders({
    anthropic: cfg.ANTHROPIC_API_URL,
    openai: cfg.OPENAI_API_URL,
    deepseek: cfg.DEEPSEEK_API_URL,
    glm: cfg.ZAI_API_URL,
    commandcode: cfg.COMMANDCODE_API_URL,
    openrouter: cfg.OPENROUTER_API_URL,
  });
  return { db: db(), box, providers, envModel: cfg.AI_MODEL };
}

export const requestIp = (request: Request): string | null =>
  clientIp(request.headers, authDeps().trustProxy);
