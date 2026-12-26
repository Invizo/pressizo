import { handleFile } from "@studio/core/media/http";
import { guardRequest } from "../../../../../lib/guard";
import { mediaDeps } from "../../../../../lib/media";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Sends the member to a short-lived signed link. Files outside their apps answer 404. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "blog.view");
  if (!guard.ok) return guard.response;
  return handleFile(mediaDeps(), guard.session, (await params).id, request);
}
