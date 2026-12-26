import { handleSetPicture, pictureResponse } from "@studio/core/auth/picture";
import { jsonResponse } from "@studio/core/auth/http";
import { authDeps } from "../../../../lib/auth";
import { mediaDeps } from "../../../../lib/media";
import { currentSession } from "../../../../lib/session";

export const dynamic = "force-dynamic";

// The caller's own profile picture. Saving it requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleSetPicture(authDeps(), mediaDeps().store, request);
}

export async function GET(): Promise<Response> {
  const session = await currentSession();
  if (!session)
    return jsonResponse(401, { error: "signed_out", message: "You are signed out. Sign in again." });
  return pictureResponse(mediaDeps().store, session.member.image);
}
