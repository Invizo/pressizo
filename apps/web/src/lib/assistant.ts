import type { AssistantDeps, AssistantRequest } from "@studio/api/assistant/http";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { aiDeps, requestIp } from "./ai";
import { studioDeps } from "./tools";

/** The Studio and the AI services as the assistant reaches them from this process. */
export const assistantDeps = async (): Promise<AssistantDeps> => ({
  studio: await studioDeps(),
  ai: aiDeps(),
});

export const assistantRequest = (session: GuardSession, request: Request): AssistantRequest => ({
  session,
  ip: requestIp(request),
});
