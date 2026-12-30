import { handleSetBio } from "@studio/core/auth/profile";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Saves what the caller says about themselves. The handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleSetBio(authDeps(), request);
}
