import { db } from "@studio/core/db/client";
import { mayWriteDocs } from "@studio/core/docs/access";
import { docNotFound } from "@studio/core/docs/messages";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { convertDocToBlog, docToPostChanges } from "@studio/github/blog/doc-blog";
import { blogActor, blogDeps } from "../../../../../../lib/blog";
import { docAnswer, textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** What a post of this app cannot have as it is in the doc. Query: app. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  if (!mayWriteDocs(guard.session)) return docAnswer(docNotFound());
  const app = new URL(request.url).searchParams.get("app") ?? "";
  return docAnswer(await docToPostChanges(db(), guard.session, (await context.params).id, app));
}

/** Makes a hidden blog post from the doc. Body: { app }. Returns { id }: open /posts/<id>. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  if (!mayWriteDocs(guard.session)) return docAnswer(docNotFound());
  const app = textOf((await readJsonBody(request)).app) ?? "";
  const actor = blogActor(guard.session, request);
  return docAnswer(
    await convertDocToBlog(await blogDeps(), guard.session, actor, (await context.params).id, { app }),
  );
}
