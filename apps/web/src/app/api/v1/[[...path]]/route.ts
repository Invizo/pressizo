import { refusalAnswer } from "@studio/api/answers";
import { handleRest } from "@studio/api/rest";
import { config } from "@studio/core/config";
import type { ToolOutcome } from "@studio/core/tools/guard";
import { refusedForImport } from "../../../../lib/maintenance";
import { guardTool, studioDeps } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/**
 * The REST API, version 1. The operation is found in the catalogue of packages/api, which also holds the permission
 * and scope it needs; `guardTool` accepts only a bearer token, never the browser's session cookie.
 */
type Context = { params: Promise<{ path?: string[] }> };

async function answer(guard: ToolOutcome, request: Request, { params }: Context): Promise<Response> {
  const closed = refusedForImport(); // /api/v1/media does not pass the proxy
  if (closed) return closed;
  if (!guard.ok) return refusalAnswer(guard.refusal, config().APP_URL, request.headers.has("authorization"));
  return handleRest(await studioDeps(), guard.caller, request, `/${((await params).path ?? []).join("/")}`);
}

export async function GET(request: Request, context: Context): Promise<Response> {
  return answer(await guardTool(request, "api"), request, context);
}
export async function POST(request: Request, context: Context): Promise<Response> {
  return answer(await guardTool(request, "api"), request, context);
}
export async function PUT(request: Request, context: Context): Promise<Response> {
  return answer(await guardTool(request, "api"), request, context);
}
export async function PATCH(request: Request, context: Context): Promise<Response> {
  return answer(await guardTool(request, "api"), request, context);
}
export async function DELETE(request: Request, context: Context): Promise<Response> {
  return answer(await guardTool(request, "api"), request, context);
}
