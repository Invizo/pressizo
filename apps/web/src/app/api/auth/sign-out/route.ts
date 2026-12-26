import { handleSignOut } from "@studio/core/auth/http";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public entry point: the handler itself requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleSignOut(authDeps(), request);
}
