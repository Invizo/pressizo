import { answerPost } from "@studio/core/website/http";
import { websiteDeps } from "../../../../../../../lib/website";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ app: string; slug: string }> };

/** One visible post with its text. The website key is the guard; other methods get 405 from it. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const { app, slug } = await params;
  return answerPost(websiteDeps(), request, app, slug);
}
export { GET as HEAD, GET as POST, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
