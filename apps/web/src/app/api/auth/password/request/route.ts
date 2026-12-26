import { handleRequestReset } from "@studio/core/auth/account-http";
import { authDeps } from "../../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public: mails a code to choose a new password. The answer never says whether the address belongs to a member.
export async function POST(request: Request): Promise<Response> {
  return handleRequestReset(authDeps(), request);
}
