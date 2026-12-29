import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { readToolSettings } from "@studio/core/tools/access";
import { changeConnection, endConnection } from "@studio/core/tools/connections";
import { connectionAnswer, refusePreview, toolMember } from "../../../../../lib/tool-member";
import { tokenDeps } from "../../../../../lib/tools";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Body: any of { name, scopes, days: number | null, apps: string[] | null, paused: boolean, signedIn: string[] }.
 * signedIn names the scopes that the tools which are signed in get too. A member changes what they made themselves, someone with "workspace.tools" everyone's, and an Owner's only another Owner. Else 403 or 404.
 */
export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const member = await toolMember(request);
  if (!member.ok) return member.response;
  const refused = refusePreview(member.session);
  if (refused) return refused;
  const { id } = await params;
  const { name, scopes, days, apps, paused, signedIn } = await readJsonBody(request);
  const settings = await readToolSettings(db());
  const change = { name, scopes, days, apps, paused, signedIn };
  const result = await changeConnection(tokenDeps(), member.acting, settings, id, change);
  return connectionAnswer(request, member.acting, result);
}

/** Ends a connection and the access of every tool that uses it, at once. Every member can end their own. */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const member = await toolMember(request);
  if (!member.ok) return member.response;
  const { id } = await params;
  const settings = await readToolSettings(db());
  const result = await endConnection(tokenDeps(), member.acting, settings, id);
  return connectionAnswer(request, member.acting, result);
}
