import { jsonResponse } from "@studio/core/auth/http";
import { checkPost } from "@studio/core/blog/check-db";
import { BODY_REQUEST_MAX, editorState, saveDraft, TOO_LONG } from "@studio/core/blog/draft";
import { getPost } from "@studio/core/blog/list";
import { db } from "@studio/core/db/client";
import { getSiteProfile } from "@studio/core/site/store";
import { authorize } from "@studio/core/rbac/authorize";
import { refusalResponse } from "@studio/core/rbac/guard";
import { readJsonUpTo } from "@studio/core/rbac/roles-http";
import { blogActor } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Autosave. Body: { body, fields, app? }. Stores the text in the Studio only. `app` moves a post that is not on
 * GitHub yet. saveDraft answers 404 for a post or an app outside the member's apps.
 */
export async function PUT(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  const body = await readJsonUpTo(request, BODY_REQUEST_MAX);
  if (!body) return jsonResponse(TOO_LONG.status, { error: TOO_LONG.code, message: TOO_LONG.message });
  const app = typeof body.app === "string" ? body.app : undefined;
  if (app !== undefined) {
    const scoped = authorize(guard.session, "blog.write", { app, mutation: true });
    if (!scoped.ok) return refusalResponse(scoped);
  }
  const { ip } = blogActor(guard.session, request);
  const result = await saveDraft(db(), guard.session, id, { body: body.body, fields: body.fields, app, ip });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  // The checks that need the database (a free slug, the library's files) run on every autosave, so the panel stays current.
  const post = await getPost(db(), guard.session, id);
  const problems = post
    ? (
        await checkPost(db(), {
          postId: id,
          app: post.appSlug,
          ...pickState(editorState(post)),
          site: await getSiteProfile(db()),
          saved: post,
          scope: guard.session.member.appScope,
        })
      ).problems
    : [];
  return jsonResponse(200, { autosavedAt: result.autosavedAt.toISOString(), problems });
}

const pickState = (s: ReturnType<typeof editorState>) => ({ fields: s.fields, body: s.body });
