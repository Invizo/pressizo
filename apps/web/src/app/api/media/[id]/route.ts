import { readJsonBody } from "@studio/core/rbac/roles-http";
import { handleDelete, handleDescribe, handleDetail } from "@studio/core/media/http";
import { guardRequest } from "../../../../lib/guard";
import { mediaActor, mediaDeps } from "../../../../lib/media";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** The scope check happens inside the handlers: a file outside the member's apps answers 404. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "blog.view");
  if (!guard.ok) return guard.response;
  return handleDetail(mediaDeps(), guard.session, (await params).id);
}

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "blog.upload");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  return handleDescribe(
    mediaDeps(),
    guard.session,
    mediaActor(guard.session, request),
    (await params).id,
    body,
  );
}

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "blog.upload");
  if (!guard.ok) return guard.response;
  return handleDelete(mediaDeps(), guard.session, mediaActor(guard.session, request), (await params).id);
}
