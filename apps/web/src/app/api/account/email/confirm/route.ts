import { handleConfirmEmail } from "@studio/core/auth/profile";
import { authDeps } from "../../../../../lib/auth";

export const dynamic = "force-dynamic";

// Changes the caller's own address when the mailed code is right. The handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleConfirmEmail(authDeps(), request);
}
