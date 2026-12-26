import { handleSetPassword } from "@studio/core/auth/profile";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Sets the caller's own password. On top of session, origin and CSRF token it takes the present password or a code.
export async function POST(request: Request): Promise<Response> {
  return handleSetPassword(authDeps(), request);
}
