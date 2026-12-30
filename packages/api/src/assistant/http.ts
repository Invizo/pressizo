import { AI_PROVIDER_IDS, AI_PROVIDERS, isModelId } from "@studio/core/ai/catalogue";
import { readJsonBodyLarge } from "@studio/core/ai/body";
import { mayConnectAi, modelFor, usableKey, type AiDeps } from "@studio/core/ai/connection";
import { AiError, failureText, type AiErrorKind } from "@studio/core/ai/provider";
import { keyRefusal, NO_STORE, refused } from "@studio/core/ai/replies";
import {
  addMessages,
  changesOf,
  claimChat,
  deleteChat,
  discardChanges,
  endBroken,
  findChat,
  listChats,
  messagesOf,
  nextOf,
  releaseChat,
  renameChat,
  startChat,
  stillBusy,
  viewOf,
  type ChatRow,
} from "@studio/core/assistant/store";
import {
  ASSISTANT_LIMITS,
  type AnswerLine,
  type Attachment,
  type StoredMessage,
} from "@studio/core/assistant/types";
import { jsonResponse } from "@studio/core/auth/http";
import { setVia } from "@studio/core/logging/context";
import { logger } from "@studio/core/logging/logger";
import { consume, LIMITS, rateLimitedResponse } from "@studio/core/rate-limit/limiter";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { z } from "zod";
import type { StudioDeps } from "../operation";
import { assistantCaller, assistantOperations, titleOfOperation } from "./caller";
import { decide, PASSED_OVER } from "./decide";
import { attached } from "./files";
import { mentionable } from "./mentions";
import { answer, type Turn } from "./turn";

/** The assistant's requests, after the route's guard. Every one of them acts for the signed-in member only. */

export type AssistantDeps = { studio: StudioDeps; ai: AiDeps };
/** `sessionId` is the sign-in of the browser that asks, so "sign me out elsewhere" knows which one to keep. */
export type AssistantRequest = { session: GuardSession; ip: string | null; sessionId?: string | null };

const NO_CHAT = () => refused(404, "not_found", "This chat was not found. It may have been deleted.");
export const ASSISTANT_MESSAGES = {
  busy: "The assistant is still answering in this chat. Wait for it, or stop it where it was started.",
  running: "A change of this chat is still being made. Wait a moment and try again.",
  tooLong: "This chat has become too long. Start a new one.",
  decide: "Apply or discard the changes first.",
  nothing: "There is nothing to go on with. Write a message.",
  invalid: "Nothing was sent. Reload the page and try again.",
  textTooLong: `Your message is too long: keep it under ${ASSISTANT_LIMITS.textChars.toLocaleString("en-US")} characters.`,
  filesTooLong: `The attached texts are too long: keep them under ${ASSISTANT_LIMITS.fileChars.toLocaleString("en-US")} characters together.`,
  fileGone: "An attached file is no longer in Files. Remove it from the message and try again.",
  noModel:
    "No model has been chosen yet. Ask the person who connected the AI provider for the team to choose one.",
  failed: "Something went wrong. Try again.",
  goOn: "Go on where you stopped.",
} as const;

/** Words for a chat, where the ones for a suggestion speak of a text. */
const PROVIDER_MESSAGES: Partial<Record<AiErrorKind, (provider: string) => string>> = {
  timeout: (p) => `${p} did not answer in time. Try again.`,
  unreachable: (p) => `${p} could not be reached or is not working at the moment. Try again.`,
  rejected: (p) =>
    `${p} refused this request. Not every model can work with the Studio's tools: choose another model, or start a new chat.`,
  cut_off: (p) => `${p} stopped before the answer was complete. Try again, or ask for less at a time.`,
  empty: (p) => `${p} sent back no answer. Try again.`,
};

/** A page of this Studio as a path. */
const path = z
  .string()
  .max(300)
  .regex(/^\/(?!\/)[^\s"[\]]*$/);

const askSchema = z.object({
  chat: z.uuid().optional(),
  /** Left out: go on after the member has decided, or where an answer broke off. */
  text: z.string().trim().min(1).max(ASSISTANT_LIMITS.textChars).optional(),
  page: path.nullable().default(null),
  mentions: z
    .array(z.object({ title: z.string().trim().min(1).max(300), path }))
    .max(ASSISTANT_LIMITS.mentions)
    .default([]),
  files: z
    .array(
      z.union([
        z.object({ id: z.uuid() }),
        z.object({
          name: z.string().trim().min(1).max(200),
          text: z.string().min(1).max(ASSISTANT_LIMITS.fileChars),
        }),
      ]),
    )
    .max(ASSISTANT_LIMITS.files)
    .default([]),
  /** What the page named to the person: their text goes there or nowhere. */
  provider: z.enum(AI_PROVIDER_IDS),
  model: z.string().refine(isModelId),
});

/** POST /api/assistant/messages: a message, or going on. Answers with one JSON object per line (AnswerLine). */
export async function handleMessage(
  { studio, ai }: AssistantDeps,
  { session, ip, sessionId }: AssistantRequest,
  request: Request,
): Promise<Response> {
  const parsed = askSchema.safeParse(await readJsonBodyLarge(request));
  if (!parsed.success)
    return refused(
      422,
      "invalid",
      parsed.error.issues[0]?.path[0] === "text" && parsed.error.issues[0].code === "too_big"
        ? ASSISTANT_MESSAGES.textTooLong
        : ASSISTANT_MESSAGES.invalid,
    );
  const input = parsed.data;
  const written = input.files.reduce((sum, f) => sum + ("text" in f ? f.text.length : 0), 0);
  if (written > ASSISTANT_LIMITS.fileChars) return refused(422, "invalid", ASSISTANT_MESSAGES.filesTooLong);
  const caller = assistantCaller(session, ip, sessionId);
  const files = await attached(studio, caller, input.files);
  if (!files) return refused(422, "file_gone", ASSISTANT_MESSAGES.fileGone);
  const said = input.text !== undefined || files.length > 0;
  const { db, now } = studio;
  const memberId = session.member.id;
  const key = await usableKey(ai, memberId, input.provider);
  if (!key.ok) return keyRefusal(input.provider, key, mayConnectAi(session));
  const model = modelFor(ai, input.provider, key, input.model);
  if (!model) return refused(409, "no_model", ASSISTANT_MESSAGES.noModel);

  let chat: ChatRow;
  if (input.chat) {
    const found = await findChat(db, memberId, input.chat);
    if (!found) return NO_CHAT();
    if (!(await claimChat(db, memberId, found.id, now())))
      return refused(409, "busy", ASSISTANT_MESSAGES.busy);
    // Counted only now: after Stop the page asks a few times until the chat is free, and that costs nobody anything.
    const limit = await consume(db, LIMITS.aiSuggest, memberId, now());
    if (!limit.allowed) {
      await releaseChat(db, found.id);
      return rateLimitedResponse(limit.retryAfterSeconds);
    }
    chat = found;
  } else {
    if (!said) return refused(422, "invalid", ASSISTANT_MESSAGES.nothing);
    const limit = await consume(db, LIMITS.aiSuggest, memberId, now());
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
    chat = await startChat(db, memberId, input.text ?? files[0]!.name, now());
  }

  let messages: StoredMessage[];
  try {
    const ready = await prepare(studio, chat, { ...input, files });
    if (ready instanceof Response) {
      await releaseChat(db, chat.id);
      return ready;
    }
    messages = ready;
  } catch (error) {
    await releaseChat(db, chat.id);
    throw error;
  }

  setVia(caller.via);
  const changes = await changesOf(db, chat.id);
  return streamed(
    (signal, line) => {
      line({ chat: { id: chat.id, title: chat.title } });
      const turn: Turn = {
        studio,
        caller,
        operations: assistantOperations(caller),
        chatId: chat.id,
        provider: { id: input.provider, api: ai.providers[input.provider], model, key: key.key },
        messages,
        changes,
        signal,
        line,
      };
      return answer(turn);
    },
    {
      left: request.signal,
      alive: () => stillBusy(db, chat.id, now()),
      end: () => releaseChat(db, chat.id),
      said: ({ kind }) => {
        const { name } = AI_PROVIDERS[input.provider];
        return failureText(kind, name, key.team, PROVIDER_MESSAGES[kind]?.(name));
      },
      base: { event: "assistant.answer", memberId, provider: input.provider, chat: chat.id },
    },
  );
}

/** The chat with the new message at its end, or why this message cannot be taken now. */
async function prepare(
  studio: StudioDeps,
  chat: ChatRow,
  input: Omit<z.output<typeof askSchema>, "files"> & { files: Attachment[] },
): Promise<StoredMessage[] | Response> {
  const { db, now } = studio;
  await endBroken(db, chat.id, now());
  const messages = await messagesOf(db, chat.id);
  const changes = await changesOf(db, chat.id);
  if (changes.some((c) => c.status === "running")) return refused(409, "running", ASSISTANT_MESSAGES.running);
  const said =
    messages.reduce((sum, m) => sum + JSON.stringify(m).length, 0) +
    changes.reduce((sum, c) => sum + (c.result?.length ?? 0), 0);
  if (said > ASSISTANT_LIMITS.chatChars) return refused(409, "too_long", ASSISTANT_MESSAGES.tooLong);
  let { text } = input;
  if (text === undefined && input.files.length === 0) {
    const next = nextOf(messages, changes);
    if (next !== "go_on")
      return refused(409, next, next === "decide" ? ASSISTANT_MESSAGES.decide : ASSISTANT_MESSAGES.nothing);
    // The models want a person's words after their own.
    if (messages.at(-1)?.role !== "assistant") return messages;
    text = ASSISTANT_MESSAGES.goOn;
  } else await discardChanges(db, chat.id, PASSED_OVER, now());
  const message: StoredMessage = {
    role: "user",
    text: text ?? "",
    page: input.page,
    at: now().toISOString(),
    ...(input.mentions.length > 0 ? { mentions: input.mentions } : {}),
    ...(input.files.length > 0 ? { files: input.files } : {}),
  };
  await addMessages(db, chat.id, [message], now());
  return [...messages, message];
}

/** Often enough that no proxy gives up while the model thinks, and that the chat stays taken. */
const STILL_HERE_MS = 15_000;

type StreamEnds = {
  left: AbortSignal;
  alive: () => Promise<unknown>;
  end: () => Promise<unknown>;
  /** What the person reads when the provider fails. */
  said: (error: AiError) => string;
  base: Record<string, unknown>;
};

function streamed(
  start: (signal: AbortSignal, line: (line: AnswerLine) => void) => ReturnType<typeof answer>,
  { left, alive, end, said, base }: StreamEnds,
): Response {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, left]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${text}\n`));
      };
      const line = (value: AnswerLine) => send(JSON.stringify(value));
      const timer = setInterval(() => {
        send("");
        alive().catch((error: unknown) => logger().warn({ ...base, err: error }, "chat not renewed"));
      }, STILL_HERE_MS);
      let last: AnswerLine | null = null;
      try {
        const { next, steps } = await start(signal, line);
        last = { done: next };
        logger().info({ ...base, ok: true, next, steps }, "assistant answered");
      } catch (error) {
        if (signal.aborted) logger().info({ ...base, ok: false }, "assistant stopped");
        else if (error instanceof AiError) {
          last = {
            error: error.kind,
            message: said(error),
          };
          logger().warn({ ...base, ok: false, kind: error.kind }, "assistant failed");
        } else {
          last = { error: "failed", message: ASSISTANT_MESSAGES.failed };
          logger().error({ ...base, ok: false, err: error }, "assistant failed");
        }
      } finally {
        clearInterval(timer);
        // Before the last line: with it the panel may send the next message at once.
        await end().catch((error: unknown) => logger().error({ ...base, err: error }, "chat not released"));
        if (last) line(last);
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
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

const decisionSchema = z.object({
  chat: z.uuid(),
  ids: z.array(z.uuid()).min(1).max(ASSISTANT_LIMITS.calls),
  decision: z.enum(["apply", "discard"]),
});

/** POST /api/assistant/changes: the member applies or discards changes the assistant asked for. */
export async function handleDecision(
  { studio }: Pick<AssistantDeps, "studio">,
  { session, ip, sessionId }: AssistantRequest,
  request: Request,
): Promise<Response> {
  const parsed = decisionSchema.safeParse(await readJsonBodyLarge(request));
  if (!parsed.success) return refused(422, "invalid", ASSISTANT_MESSAGES.invalid);
  const decided = await decide(studio, assistantCaller(session, ip, sessionId), parsed.data);
  return decided ? jsonResponse(200, decided, NO_STORE) : NO_CHAT();
}

/** GET /api/assistant/chats?q= */
export async function handleChats(
  { studio }: Pick<AssistantDeps, "studio">,
  { session }: AssistantRequest,
  request: Request,
): Promise<Response> {
  const search = new URL(request.url).searchParams.get("q")?.slice(0, 200);
  const chats = await listChats(studio.db, session.member.id, studio.now(), search);
  return jsonResponse(200, { chats }, NO_STORE);
}

const isId = (id: string) => z.uuid().safeParse(id).success;

/** GET /api/assistant/chats/{id} */
export async function handleChat(
  { studio }: Pick<AssistantDeps, "studio">,
  { session }: AssistantRequest,
  id: string,
): Promise<Response> {
  const chat = isId(id) ? await findChat(studio.db, session.member.id, id) : null;
  if (!chat) return NO_CHAT();
  const now = studio.now();
  await endBroken(studio.db, id, now);
  const view = viewOf(
    chat,
    await messagesOf(studio.db, id),
    await changesOf(studio.db, id),
    titleOfOperation,
    now,
  );
  return jsonResponse(200, view, NO_STORE);
}

/** PATCH /api/assistant/chats/{id} with a title. */
export async function handleRename(
  { studio }: Pick<AssistantDeps, "studio">,
  { session }: AssistantRequest,
  request: Request,
  id: string,
): Promise<Response> {
  const { title } = await readJsonBodyLarge(request);
  if (typeof title !== "string" || !title.trim())
    return refused(422, "invalid", "Write a name for the chat.");
  return isId(id) && (await renameChat(studio.db, session.member.id, id, title))
    ? jsonResponse(200, { ok: true }, NO_STORE)
    : NO_CHAT();
}

/** DELETE /api/assistant/chats/{id} */
export async function handleDelete(
  { studio }: Pick<AssistantDeps, "studio">,
  { session }: AssistantRequest,
  id: string,
): Promise<Response> {
  return isId(id) && (await deleteChat(studio.db, session.member.id, id))
    ? jsonResponse(200, { ok: true }, NO_STORE)
    : NO_CHAT();
}

/** GET /api/assistant/mentions?q=: posts, docs, projects and tasks the person can point at with "@". */
export async function handleMentions(
  { studio }: Pick<AssistantDeps, "studio">,
  { session, ip, sessionId }: AssistantRequest,
  request: Request,
): Promise<Response> {
  const search = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  return jsonResponse(
    200,
    { items: await mentionable(studio, assistantCaller(session, ip, sessionId), search) },
    NO_STORE,
  );
}
