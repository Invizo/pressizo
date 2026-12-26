import { answerPosts } from "@studio/core/website/http";
import { websiteDeps } from "../../../../../../lib/website";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ app: string }> };

/** The visible posts of the key's app. The website key is the guard; other methods get 405 from it. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  return answerPosts(websiteDeps(), request, (await params).app);
}
export { GET as HEAD, GET as POST, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
