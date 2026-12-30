import { handleConnect, handleConnectionStatus } from "@studio/core/ai/http";
import { aiDeps, requestIp } from "../../../../lib/ai";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The providers the signed-in member has connected and the one in use. Never a key. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleConnectionStatus(aiDeps(), guard.session);
}

/** Checks the key with the chosen provider and stores it, sealed, for the signed-in member, and for the team when they share it. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.connect");
  if (!guard.ok) return guard.response;
  return handleConnect(aiDeps(), guard.session, request, requestIp(request));
}
