import { z } from "zod";
import type { ResolvedSession } from "../auth/sessions";
import { logger } from "../logging/logger";
import { resizeForBlog } from "../media/blog";
import { consume, LIMITS, rateLimitedResponse } from "../rate-limit/limiter";
import { authorize } from "../rbac/authorize";
import { refusalResponse } from "../rbac/guard";
import { readJsonBodyLarge } from "./body";
import { AI_PROVIDERS, IMAGE_PROVIDER_IDS } from "./catalogue";
import { mayConnectAi, usableKey, type AiDeps } from "./connection";
import { composeCoverPrompt, COVER_LIMITS, coverHasSubject } from "./cover-prompt";
import { AI_IMAGE_MESSAGES, AiError, failureText } from "./provider";
import { failedCall, keyRefusal, refused } from "./replies";
import { readImageModels } from "./settings";

const bodySchema = z.object({
  title: z.string().max(COVER_LIMITS.titleChars).optional(),
  description: z.string().max(COVER_LIMITS.descriptionChars).optional(),
  instruction: z.string().max(COVER_LIMITS.instructionChars).optional(),
  /** The provider the page named to the person. The text goes there or nowhere. */
  provider: z.enum(IMAGE_PROVIDER_IDS),
  /** The app of the post, checked against the member's scope. */
  app: z.string().min(1).max(100),
});

/**
 * POST /api/ai/cover, after the route's guard. Makes one cover picture with the signed-in member's own key, or the
 * team's, and answers with the file, cut to the site's 1600 by 900 and under its 1 MB limit. Nothing is stored: the picture becomes a file
 * only when the person takes it, through the same upload as any other. Nothing about the post is logged.
 */
export async function handleCover(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
  options: { now?: Date } = {},
): Promise<Response> {
  const parsed = bodySchema.safeParse(await readJsonBodyLarge(request));
  if (!parsed.success) {
    return refused(422, "invalid", "The request was not complete. Reload the page and try again.");
  }
  const input = parsed.data;
  // Someone who may not add files could not keep the picture they paid for.
  for (const permission of ["ai.use", "blog.upload"] as const) {
    const allowed = authorize(session, permission, { app: input.app, mutation: true });
    if (!allowed.ok) return refusalResponse(allowed);
  }
  if (!coverHasSubject(input)) {
    return refused(422, "subject_needed", "Give the post a title, or say what the picture should show.");
  }

  const limit = await consume(deps.db, LIMITS.aiCover, session.member.id, options.now);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const { name } = AI_PROVIDERS[input.provider];
  const model = (await readImageModels(deps.db))[input.provider];
  const images = deps.providers[input.provider].images;
  if (!model || !images) {
    return refused(
      409,
      "no_model",
      `No picture model has been chosen for ${name} yet. Ask an Owner to pick one on the Settings page.`,
    );
  }
  const key = await usableKey(deps, session.member.id, input.provider);
  if (!key.ok) return keyRefusal(input.provider, key, mayConnectAi(session));

  const prompt = composeCoverPrompt(input);
  const base = {
    event: "ai.cover",
    memberId: session.member.id,
    provider: input.provider,
    promptChars: prompt.length,
  };
  try {
    const made = await images.make({ credential: key.key, model, prompt });
    const cover = await resizeForBlog(made, { crop: "cover" }).catch(() => {
      throw new AiError("empty", name);
    });
    logger().info({ ...base, ok: true, resultBytes: cover.bytes.length }, "ai cover made");
    return new Response(new Uint8Array(cover.bytes), {
      headers: { "content-type": cover.mime, "cache-control": "no-store" },
    });
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    logger().warn({ ...base, ok: false, kind: error.kind }, "ai cover failed");
    // The picture model is the Owner's choice for everyone, whoever's key it is.
    const own = AI_IMAGE_MESSAGES[error.kind]?.(name);
    return failedCall(error, failureText(error.kind, name, key.team && !own, own));
  }
}
