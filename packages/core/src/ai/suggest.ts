import { z } from "zod";
import { jsonResponse } from "../auth/http";
import type { ResolvedSession } from "../auth/sessions";
import { authorize } from "../rbac/authorize";
import { refusalResponse } from "../rbac/guard";
import { readJsonBodyLarge } from "./body";
import { consume, LIMITS, rateLimitedResponse } from "../rate-limit/limiter";
import { logger } from "../logging/logger";
import { AI_PROVIDER_IDS, AI_PROVIDERS, isModelId } from "./catalogue";
import { mayConnectAi, modelFor, usableKey, type AiDeps } from "./connection";
import { AI_ACTIONS, AI_LIMITS, composeRequest, PLAN_ACTIONS } from "./instructions";
import { AiError, failureText } from "./provider";
import { failedCall, keyRefusal, NO_STORE, refused } from "./replies";

const bodySchema = z.object({
  action: z.enum([...AI_ACTIONS, ...PLAN_ACTIONS]),
  instruction: z.string().max(AI_LIMITS.instructionChars).optional(),
  text: z.string().max(AI_LIMITS.textChars).optional(),
  skill: z.string().max(AI_LIMITS.skillChars).optional(),
  maxChars: z.number().int().min(1).max(AI_LIMITS.maxCharsCeiling).optional(),
  /**
   * The provider the page named to the person. The text goes there or nowhere, also when they have picked another one
   * since. A page opened before there was a choice names none, and it said OpenAI.
   */
  provider: z.enum(AI_PROVIDER_IDS).default("openai"),
  /** The model the page named to the person. A page opened before there was a choice names none. */
  model: z.string().refine(isModelId).optional(),
  /** The chat so far: each answer with what the person asked next. */
  turns: z
    .array(
      z.object({
        answer: z.string().min(1).max(AI_LIMITS.textChars),
        ask: z.string().trim().min(1).max(AI_LIMITS.instructionChars),
      }),
    )
    .max(AI_LIMITS.turns)
    .refine((turns) => turns.reduce((sum, t) => sum + t.answer.length, 0) <= AI_LIMITS.turnsChars)
    .optional(),
  /** Send the answer in pieces, as the provider writes it. */
  stream: z.boolean().default(false),
  /** The app the text belongs to, when it belongs to one; checked against the member's scope. */
  app: z.string().min(1).max(100).optional(),
});

const count = (n: number) => n.toLocaleString("en-US");
/** What the person can do about a request that was refused, by the field that did not fit. */
const INVALID: Record<string, string> = {
  text: `The text is too long: AI takes up to ${count(AI_LIMITS.textChars)} characters.`,
  instruction: `Your message is too long: keep it under ${count(AI_LIMITS.instructionChars)} characters.`,
  skill: `The writing skill is too long: keep it under ${count(AI_LIMITS.skillChars)} characters.`,
  turns: "The chat has become too long. Close it and start a new one.",
  model: "Choose another model in the model menu.",
};

/**
 * POST /api/ai/suggest, after the route's guard. Reads the action, the person's instruction and the text from
 * the request; adds only the fixed instruction; calls the provider with the signed-in member's own key, or the team's.
 * Nothing about the text is logged: only the action, the provider, the sizes and the outcome.
 * With `stream` the answer is one JSON object per line: `{text}` for each piece, then `{done}` or `{error, message}`.
 */
export async function handleSuggest(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
  now?: Date,
): Promise<Response> {
  const parsed = bodySchema.safeParse(await readJsonBodyLarge(request));
  if (!parsed.success) {
    return refused(
      422,
      "invalid",
      `Nothing was sent. ${INVALID[String(parsed.error.issues[0]?.path[0])] ?? "Reload the page and try again."}`,
    );
  }
  const input = parsed.data;
  if (input.action === "draft" && !input.instruction?.trim()) {
    return refused(422, "instruction_needed", "Type what the draft should be about.");
  }
  if (input.action !== "draft" && !input.text?.trim()) {
    return refused(422, "text_needed", "There is no text to send. Select some text first.");
  }
  if (input.app) {
    const scoped = authorize(session, "ai.use", { app: input.app, mutation: true });
    if (!scoped.ok) return refusalResponse(scoped);
  }

  const limit = await consume(deps.db, LIMITS.aiSuggest, session.member.id, now);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const { name } = AI_PROVIDERS[input.provider];
  const key = await usableKey(deps, session.member.id, input.provider);
  if (!key.ok) return keyRefusal(input.provider, key, mayConnectAi(session));

  const model = modelFor(deps, input.provider, key, input.model);
  if (!model) {
    return refused(
      409,
      "no_model",
      key.team
        ? `No model has been chosen for ${name} yet. Ask the person who connected it for the team to choose one.`
        : `Choose a model for ${name} in the model menu first.`,
    );
  }
  const said = (error: AiError) => failureText(error.kind, name, key.team);

  const sent = composeRequest(input);
  const base = {
    event: "ai.suggest",
    memberId: session.member.id,
    action: input.action,
    provider: input.provider,
    instructionChars: sent.instruction.length,
    textChars: sent.messages.reduce((sum, m) => sum + m.text.length, 0),
  };
  const call = { credential: key.key, model, instruction: sent.instruction, messages: sent.messages };
  const provider = deps.providers[input.provider];
  if (input.stream)
    return streamed((signal) => provider.stream({ ...call, signal }), request.signal, base, said);
  try {
    const suggestion = await provider.complete(call);
    logger().info({ ...base, ok: true, resultChars: suggestion.length }, "ai suggestion made");
    return jsonResponse(200, { suggestion, model }, NO_STORE);
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    logger().warn({ ...base, ok: false, kind: error.kind }, "ai suggestion failed");
    return failedCall(error, said(error));
  }
}

/** Often enough that no proxy between the Studio and the browser gives up while the model thinks. */
const STILL_HERE_MS = 15_000;

/** The answer in pieces. A failure can come after the first piece, so here it is a line and not a status. */
function streamed(
  start: (signal: AbortSignal) => AsyncIterable<string>,
  left: AbortSignal,
  base: Record<string, unknown>,
  said: (error: AiError) => string,
): Response {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, left]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (value: unknown) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${value ? JSON.stringify(value) : ""}\n`));
      };
      const alive = setInterval(() => line(null), STILL_HERE_MS);
      let resultChars = 0;
      try {
        for await (const text of start(signal)) {
          resultChars += text.length;
          line({ text });
        }
        line({ done: true });
        logger().info({ ...base, ok: true, resultChars }, "ai suggestion made");
      } catch (error) {
        if (signal.aborted) logger().info({ ...base, ok: false, resultChars }, "ai suggestion stopped");
        else {
          const known = error instanceof AiError ? error : null;
          line({
            error: known?.kind ?? "failed",
            message: known ? said(known) : "Something went wrong. Try again.",
          });
          const entry = { ...base, ok: false, resultChars };
          if (known) logger().warn({ ...entry, kind: known.kind }, "ai suggestion failed");
          else logger().error({ ...entry, err: error }, "ai suggestion failed");
        }
      } finally {
        clearInterval(alive);
        if (!signal.aborted) controller.close();
      }
    },
    cancel() {
      stop.abort();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      // no-transform and the second header keep proxies from holding the pieces back.
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
