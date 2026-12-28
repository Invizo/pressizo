import { clientIp } from "@studio/core/auth/http";
import { hasThumb, thumbKey } from "@studio/core/media/service";
import { limitOrResponse, LIMITS } from "@studio/core/rate-limit/limiter";
import { sharedPost } from "@studio/networks/publishing/share";
import { authDeps } from "../../../../../lib/auth";
import { shareDeps } from "../../../../../lib/publishing";

export const dynamic = "force-dynamic";

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};

/** Public: one file of the post behind this address, and of no other. `?size=thumb` sends the small picture. */
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string; id: string }> },
): Promise<Response> {
  const { db, trustProxy } = authDeps();
  const limited = await limitOrResponse(db, LIMITS.sharedPostIp, clientIp(request.headers, trustProxy));
  if (limited) return limited;
  const { token, id } = await context.params;
  const deps = await shareDeps();
  const file = (await sharedPost(deps, token))?.media.find((m) => m.id === id);
  if (!file) return new Response(null, { status: 404, headers: HEADERS });
  const small = new URL(request.url).searchParams.get("size") === "thumb" && hasThumb(file);
  const location = await deps.media.store.signedUrl(small ? thumbKey(file.storageKey) : file.storageKey, {
    // Long enough to play a video to its end, short enough that a copied address is soon worth nothing.
    expiresInSeconds: 10 * 60,
    fileName: file.fileName,
  });
  return new Response(null, { status: 302, headers: { ...HEADERS, location } });
}
