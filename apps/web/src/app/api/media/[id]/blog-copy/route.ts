import { handleBlogCopy } from "@studio/core/media/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { guardRequest } from "../../../../../lib/guard";
import { mediaActor, mediaDeps } from "../../../../../lib/media";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Offered resize for a blog image over 1 MB. Body { crop, position?, preview? }; a preview only returns the sizes. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "blog.upload");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  return handleBlogCopy(
    mediaDeps(),
    guard.session,
    mediaActor(guard.session, request),
    (await params).id,
    body,
  );
}
