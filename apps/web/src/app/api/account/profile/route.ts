import { handleSetName } from "@studio/core/auth/profile";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Saves the caller's own display name. The handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleSetName(authDeps(), request);
}
