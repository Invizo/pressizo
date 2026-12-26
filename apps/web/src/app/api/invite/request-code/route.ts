import { handleInviteRequestCode } from "@studio/core/team/http";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public entry point: the invitee has no session. The invite link is the credential; same-origin only.
export async function POST(request: Request): Promise<Response> {
  return handleInviteRequestCode(authDeps(), request);
}
