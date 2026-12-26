import { jsonResponse } from "@studio/core/auth/http";
import { handleList, handleUpload, listAppFilter, uploadTarget } from "@studio/core/media/http";
import { MEDIA_MESSAGES } from "@studio/core/media/messages";
import { guardRequest } from "../../../lib/guard";
import { refusedForImport } from "../../../lib/maintenance";
import { mediaActor, mediaDeps } from "../../../lib/media";

export const dynamic = "force-dynamic";

/** Files the member may see. `?app=` asks for one app and gets 404 when it is outside their scope. */
export async function GET(request: Request): Promise<Response> {
  const closed = refusedForImport();
  if (closed) return closed;
  const app = listAppFilter(request);
  const guard = await guardRequest(request, "blog.view", { app: app ?? undefined });
  if (!guard.ok) return guard.response;
  return handleList(mediaDeps(), guard.session, request);
}

/** Uploads one file as the raw request body. The `x-app` header is for a file of one app only; without it every app shares the file. */
export async function POST(request: Request): Promise<Response> {
  const closed = refusedForImport();
  if (closed) return closed;
  const target = uploadTarget(request);
  if (!target) {
    const guard = await guardRequest(request, "blog.upload");
    if (!guard.ok) return guard.response;
    return jsonResponse(400, { error: "bad_request", message: MEDIA_MESSAGES.appUnknown });
  }
  const guard = await guardRequest(request, "blog.upload", { app: target.app ?? undefined });
  if (!guard.ok) return guard.response;
  return handleUpload(mediaDeps(), guard.session, mediaActor(guard.session, request), request);
}
