import { pictureKey, pictureResponse } from "@studio/core/auth/picture";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { mediaDeps } from "../../../../../../lib/media";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** A member's profile picture, for the Team page. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.members");
  if (!guard.ok) return guard.response;
  return pictureResponse(mediaDeps().store, await pictureKey(authDeps(), (await params).id));
}
