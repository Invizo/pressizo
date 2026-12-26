import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { removeApp } from "@studio/core/apps/remove";
import { setAppSwitch, type SwitchActor } from "@studio/core/apps/switches";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ slug: string }> };

const actorOf = ({ member }: ResolvedSession, request: Request): SwitchActor => ({
  memberId: member.id,
  email: member.email,
  name: member.name,
  ip: clientIp(request.headers, authDeps().trustProxy),
});

/** Body: { blog?: boolean, social?: boolean }. The guard answers 404 for an app outside the member's scope. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { slug } = await params;
  const guard = await guardRequest(request, "workspace.apps", { app: slug });
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  const result = await setAppSwitch(db(), actorOf(guard.session, request), slug, {
    blog: flag(body.blog),
    social: flag(body.social),
  });
  if (!result.ok) return jsonResponse(result.status, { error: "app_switch", message: result.message });
  return jsonResponse(200, { blogEnabled: result.blogEnabled, socialEnabled: result.socialEnabled });
}

/** Takes an app that holds nothing out of the Studio. The answer names what it holds when there is something. */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const { slug } = await params;
  const guard = await guardRequest(request, "workspace.apps", { app: slug });
  if (!guard.ok) return guard.response;
  const result = await removeApp(db(), actorOf(guard.session, request), slug);
  if (!result.ok)
    return jsonResponse(result.status, { error: result.code, message: result.message, holds: result.holds });
  return jsonResponse(200, { name: result.name });
}
