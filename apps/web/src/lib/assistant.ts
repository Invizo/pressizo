import type { AssistantDeps, AssistantRequest } from "@studio/api/assistant/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { aiDeps, requestIp } from "./ai";
import { studioDeps } from "./tools";

/** The Studio and the AI services as the assistant reaches them from this process. */
export const assistantDeps = async (): Promise<AssistantDeps> => ({
  studio: await studioDeps(),
  ai: aiDeps(),
});

export const assistantRequest = (session: ResolvedSession, request: Request): AssistantRequest => ({
  session,
  ip: requestIp(request),
  sessionId: session.session.id,
});
