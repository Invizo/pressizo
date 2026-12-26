import { handleRemovePicture } from "@studio/core/auth/picture";
import { authDeps } from "../../../../../lib/auth";
import { mediaDeps } from "../../../../../lib/media";

export const dynamic = "force-dynamic";

// Removes the caller's own profile picture. The handler requires a live session, the same origin and a CSRF token.
export async function POST(request: Request): Promise<Response> {
  return handleRemovePicture(authDeps(), mediaDeps().store, request);
}
