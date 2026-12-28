import { jsonResponse } from "@studio/core/auth/http";
import { renameApp } from "@studio/core/apps/add";
import { removeApp } from "@studio/core/apps/remove";
import { setAppSwitch } from "@studio/core/apps/switches";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { appActor } from "../../../../lib/app-actor";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ slug: string }> };

/** Body: { blog?: boolean, social?: boolean, authors?: boolean }. The guard answers 404 for an app outside the member's scope. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { slug } = await params;
  const guard = await guardRequest(request, "workspace.apps", { app: slug });
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  const result = await setAppSwitch(db(), appActor(guard.session, request), slug, {
    blog: flag(body.blog),
    social: flag(body.social),
    authors: flag(body.authors),
  });
  if (!result.ok) return jsonResponse(result.status, { error: "app_switch", message: result.message });
  return jsonResponse(200, {
    blogEnabled: result.blogEnabled,
    socialEnabled: result.socialEnabled,
    showAuthors: result.showAuthors,
  });
}

/** Body { name }: another name for an app of a Studio that keeps its posts itself. */
export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const { slug } = await params;
  const guard = await guardRequest(request, "workspace.apps", { app: slug });
  if (!guard.ok) return guard.response;
  const { name } = await readJsonBody(request);
  const result = await renameApp(db(), appActor(guard.session, request), slug, name);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { slug: result.slug, name: result.name });
}

/** Takes an app that holds nothing out of the Studio. The answer names what it holds when there is something. */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const { slug } = await params;
  const guard = await guardRequest(request, "workspace.apps", { app: slug });
  if (!guard.ok) return guard.response;
  const result = await removeApp(db(), appActor(guard.session, request), slug);
  if (!result.ok)
    return jsonResponse(result.status, { error: result.code, message: result.message, holds: result.holds });
  return jsonResponse(200, { name: result.name });
}
