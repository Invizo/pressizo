import { handleResetPassword } from "@studio/core/auth/account-http";
import { authDeps } from "../../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public: the emailed code sets a new password and signs every browser of that member out.
export async function POST(request: Request): Promise<Response> {
  return handleResetPassword(authDeps(), request);
}
