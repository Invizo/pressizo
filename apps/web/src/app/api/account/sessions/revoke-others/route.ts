import { handleRevokeOtherSessions } from "@studio/core/auth/http";
import { authDeps } from "../../../../../lib/auth";

export const dynamic = "force-dynamic";

// Acts only on the caller's own account: the handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleRevokeOtherSessions(authDeps(), request);
}
