import { handleRequestEmail } from "@studio/core/auth/profile";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Mails a code to the new address the caller wants. The handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleRequestEmail(authDeps(), request);
}
