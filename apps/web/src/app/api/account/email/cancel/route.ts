import { handleCancelEmail } from "@studio/core/auth/profile";
import { authDeps } from "../../../../../lib/auth";

export const dynamic = "force-dynamic";

// Drops the caller's own pending change of address. The handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleCancelEmail(authDeps(), request);
}
