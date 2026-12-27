import type { Config } from "../config";
import type { SecretBox } from "../crypto/secrets";
import type { Db } from "../db/client";
import type { AiDeps } from "./connection";
import { createAiProviders } from "./providers";

/** What the AI code needs, for the web process and the worker alike. */
export const aiDepsFrom = (cfg: Config, db: Db, box: SecretBox): AiDeps => ({
  db,
  box,
  providers: createAiProviders({
    anthropic: cfg.ANTHROPIC_API_URL,
    openai: cfg.OPENAI_API_URL,
    deepseek: cfg.DEEPSEEK_API_URL,
    glm: cfg.ZAI_API_URL,
    commandcode: cfg.COMMANDCODE_API_URL,
    openrouter: cfg.OPENROUTER_API_URL,
  }),
  envModel: cfg.AI_MODEL,
});
