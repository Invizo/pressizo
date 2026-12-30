import { answerAuthorPicture } from "@studio/core/website/http";
import { websiteDeps } from "../../../../../../../lib/website";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ app: string; file: string }> };

/** The picture of who wrote a visible post, where the website may name them. Public, as visitors' browsers load it. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const { app, file } = await params;
  return answerAuthorPicture(websiteDeps(), request, app, file);
}
export { GET as HEAD, GET as POST, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
