import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { csrfTokenFor } from "../auth/csrf";
import { createSession } from "../auth/sessions";
import { createSecretBox } from "../crypto/secrets";
import { activityLog, aiKeys, media, members, rateLimitCounters, roles, settings } from "../db/schema";
import { LIMITS } from "../rate-limit/limiter";
import { guardRequest } from "../rbac/guard";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import type { AiProviderId } from "./catalogue";
import { connectAi, ownKeys, type AiDeps } from "./connection";
import { handleCover } from "./cover";
import { composeCoverPrompt } from "./cover-prompt";
import { handlePictureModel, handlePictureModelChange } from "./picture-model-http";
import { createAiProviders } from "./providers";
import { readImageModels } from "./settings";

let fx: AuthFixture;
let mock: Awaited<ReturnType<typeof startMockServer>>;
let deps: AiDeps;
const box = createSecretBox({ current: 1, keys: { 1: Buffer.alloc(32, 5) } });
type Who = { id: string; token: string; csrf: string };
let writer: Who;
let owner: Who;

async function person(id: string): Promise<Who> {
  const { token, session } = await createSession(fx.deps, { memberId: id });
  return { id, token, csrf: csrfTokenFor(session.csrfSecret) };
}

const requestOf = (who: Who, path: string, body?: unknown) =>
  new Request(`${fx.deps.appUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      origin: fx.deps.appUrl,
      cookie: `studio_session=${who.token}`,
      "x-csrf-token": who.csrf,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const POST = {
  title: "Autumn sale",
  description: "What is new in the shop",
  app: "gridora",
  provider: "openai",
};

/** What the route does: the guard, then the handler. */
async function cover(who: Who, body: unknown = POST) {
  const request = requestOf(who, "/api/ai/cover", body);
  const g = await guardRequest(fx.deps, request, "ai.use");
  return g.ok ? handleCover(deps, g.session, request) : g.response;
}
const refusal = async (res: Response) => ({
  status: res.status,
  ...((await res.json()) as { error: string; message: string }),
});
const pictureCalls = () =>
  listRequests({}).filter((r) => r.path === "/v1/images/generations" || r.path === "/api/v1/images");
const setModel = (provider: string, model: string) =>
  fx.db.insert(settings).values({ key: `ai.image_model.${provider}`, value: model });
const connect = (who: Who, key: string, provider: AiProviderId = "openai") =>
  connectAi(deps, { memberId: who.id, email: "x@example.com", name: "", ip: null }, provider, key);

/** Runs with the writer role lacking one permission, then gives it back. */
async function without(permission: string, run: () => Promise<void>) {
  const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
  const before = role!.permissions;
  const set = (permissions: string[]) =>
    fx.db.update(roles).set({ permissions }).where(eq(roles.id, role!.id));
  await set(before.filter((p: string) => p !== permission));
  try {
    await run();
  } finally {
    await set(before);
  }
}

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  fx = await createAuthFixture();
  deps = { db: fx.db, box, providers: createAiProviders(mockAiUrls(mock.url)) };
  const id = await fx.addMember("writer@example.com");
  const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
  await fx.db
    .update(members)
    .set({ roleId: role!.id, appScope: ["gridora"] })
    .where(eq(members.id, id));
  writer = await person(id);
  owner = await person(fx.ownerId);
});
afterAll(async () => {
  await mock.close();
  await fx.close();
});
beforeEach(async () => {
  await fx.db.delete(settings);
  await fx.db.delete(aiKeys);
  await fx.db.delete(rateLimitCounters);
  await setModel("openai", "mock-image-model");
  await connect(writer, "sk-mock-writer");
  resetAll();
});

describe("POST /api/ai/cover", () => {
  it("answers with a picture of 1600 by 900 under the site's limit, made from what the panel showed", async () => {
    const res = await cover(writer, { ...POST, instruction: "In watercolour" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 1600, height: 900, format: "jpeg" });
    expect(bytes.length).toBeLessThan(1024 * 1024);
    expect(pictureCalls()).toHaveLength(1);
    expect(pictureCalls()[0]!.body).toMatchObject({
      model: "mock-image-model",
      prompt: composeCoverPrompt({ ...POST, instruction: "In watercolour" }),
    });
  });

  it("stores no file: the picture is only an offer", async () => {
    expect((await cover(writer)).status).toBe(200);
    expect(await fx.db.select().from(media)).toHaveLength(0);
  });

  it("uses the provider the page named, with that provider's model", async () => {
    await setModel("openrouter", "mock/picture");
    await connect(writer, "sk-mock-router", "openrouter");
    resetAll();
    expect((await cover(writer, { ...POST, provider: "openrouter" })).status).toBe(200);
    expect(pictureCalls().map((r) => r.service)).toEqual(["openrouter"]);
  });

  it("asks nobody when the role may not use AI, or may not add the file afterwards", async () => {
    for (const permission of ["ai.use", "blog.upload"]) {
      await without(permission, async () => expect((await cover(writer)).status).toBe(403));
    }
    expect(pictureCalls()).toHaveLength(0);
  });

  it("asks nobody for a signed-out caller or an app outside the member's scope", async () => {
    expect((await cover({ ...writer, token: "none" })).status).toBe(401);
    expect((await cover(writer, { ...POST, app: "other-app" })).status).toBe(404);
    expect(pictureCalls()).toHaveLength(0);
  });

  it("says what is missing: a subject, a model, a key, a provider that makes pictures", async () => {
    expect(await refusal(await cover(writer, { ...POST, title: " ", description: "" }))).toMatchObject({
      status: 422,
      error: "subject_needed",
    });
    expect((await cover(writer, { ...POST, provider: "anthropic" })).status).toBe(422);
    // The writer's key for OpenAI does not stand in for one at OpenRouter.
    await setModel("openrouter", "mock/picture");
    expect(await refusal(await cover(writer, { ...POST, provider: "openrouter" }))).toMatchObject({
      status: 409,
      error: "not_connected",
    });
    await fx.db.delete(settings);
    expect(await refusal(await cover(writer))).toMatchObject({ status: 409, error: "no_model" });
    expect(pictureCalls()).toHaveLength(0);
  });

  it("explains a refused picture in words about pictures, without the key", async () => {
    await connect(writer, "sk-mock-blocked");
    const answer = await refusal(await cover(writer));
    expect(answer).toMatchObject({ status: 422, error: "rejected" });
    expect(answer.message).toContain("refused to make this picture");
    expect(JSON.stringify(answer)).not.toContain("sk-mock-blocked");
  });

  it("stops after ten pictures in ten minutes", async () => {
    for (let i = 0; i < LIMITS.aiCover.limit; i++) expect((await cover(writer)).status).toBe(200);
    expect((await cover(writer)).status).toBe(429);
    expect(pictureCalls()).toHaveLength(LIMITS.aiCover.limit);
  });
});

describe("the picture model setting", () => {
  const change = async (who: Who, body: unknown) => {
    const fixed = { ...deps, envModel: "fixed-writer" };
    const request = requestOf(who, "/api/ai/picture-model", body);
    const g = await guardRequest(fx.deps, request, "workspace.setup");
    return g.ok ? handlePictureModelChange(fixed, g.session, request, null) : g.response;
  };
  const status = async (provider: string) => {
    const fixed = { ...deps, envModel: "fixed-writer" };
    const request = requestOf(owner, `/api/ai/picture-model?provider=${provider}`);
    const g = await guardRequest(fx.deps, request, "workspace.setup");
    return g.ok ? handlePictureModel(fixed, g.session, request) : g.response;
  };

  it("is the Owner's, stands beside the writing model and is not touched by AI_MODEL", async () => {
    const body = { provider: "openai", model: "gpt-image-new" };
    await connect(owner, "sk-mock-owner");
    expect((await change(writer, body)).status).toBe(403);
    expect((await change(owner, body)).status).toBe(200);
    expect((await readImageModels(fx.db)).openai).toBe("gpt-image-new");
    expect((await ownKeys(deps, owner.id)).connected).toMatchObject([{ provider: "openai", model: null }]);
    const rows = await fx.db.select().from(activityLog);
    expect(rows.map((r) => r.action)).toContain("ai.image_model_changed");
    expect((await change(owner, { ...body, model: "" })).status).toBe(200);
    expect((await readImageModels(fx.db)).openai).toBeNull();
    for (const model of ["has space", null, 7])
      expect((await change(owner, { provider: "openai", model })).status).toBe(422);
  });

  it("offers only picture models, and only for providers that make pictures", async () => {
    await connect(owner, "sk-mock-owner");
    expect(await (await status("openai")).json()).toMatchObject({
      model: "mock-image-model",
      available: ["mock-image-model"],
    });
    expect((await status("anthropic")).status).toBe(422);
    expect((await change(owner, { provider: "anthropic", model: "x" })).status).toBe(422);
  });
});
