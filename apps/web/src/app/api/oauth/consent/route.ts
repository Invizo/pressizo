import { handleConsent } from "@studio/core/tools/oauth/consent";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// The member's own answer: the handler requires a live session, the same origin and a CSRF token, no role preview,
// and that the workspace lets this member connect tools.
export async function POST(request: Request): Promise<Response> {
  return handleConsent(authDeps(), request);
}
