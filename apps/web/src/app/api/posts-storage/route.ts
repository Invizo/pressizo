import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { readStorage } from "@studio/core/site/storage";
import { changePostStorage } from "@studio/github/post-storage";
import { githubActor } from "../../../lib/github";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body { storage: "studio" | "github" }: where all posts are kept from now on. Works without a GitHub App. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const storage = readStorage((await readJsonBody(request)).storage);
  if (!storage) return jsonResponse(400, { error: "storage", message: "Choose where posts are kept first." });
  const result = await changePostStorage(db(), githubActor(guard.session, request), storage);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { storage: result.storage, posts: result.posts });
}
