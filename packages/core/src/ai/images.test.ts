import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { AI_PROVIDER_IDS, IMAGE_PROVIDER_IDS } from "./catalogue";
import { composeCoverPrompt, COVER_INSTRUCTION, coverHasSubject } from "./cover-prompt";
import { AiError, type AiErrorKind } from "./provider";
import { createAiProviders, type AiProviders } from "./providers";
import { coverProvider, type ImageModelSettings } from "./settings";

let mock: Awaited<ReturnType<typeof startMockServer>>;
let providers: AiProviders;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  providers = createAiProviders(mockAiUrls(mock.url));
});
afterAll(() => mock.close());
beforeEach(() => resetAll());

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const make = (id: (typeof IMAGE_PROVIDER_IDS)[number], model: string, credential = "sk-mock-ok") =>
  providers[id].images!.make({ credential, model, prompt: "A hill" });

async function kindOf(promise: Promise<unknown>): Promise<AiErrorKind> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AiError);
  return (error as AiError).kind;
}

describe("the prompt", () => {
  it("holds the fixed instruction and what the post and the person say, and leaves out what is empty", () => {
    expect(
      composeCoverPrompt({ title: " Autumn sale ", description: "", instruction: "In watercolour" }),
    ).toBe(
      `${COVER_INSTRUCTION}\n\nTitle of the post: Autumn sale\n\nThe person's instruction: In watercolour`,
    );
    expect(coverHasSubject({ title: "  ", description: "" })).toBe(false);
    expect(coverHasSubject({ instruction: "A hill" })).toBe(true);
  });
});

describe("providers that make pictures", () => {
  it("are the ones the catalogue names", () => {
    expect(AI_PROVIDER_IDS.filter((id) => providers[id].images)).toEqual([...IMAGE_PROVIDER_IDS]);
  });

  it("OpenAI: asks for one 16:9 JPEG and reads the picture out of the answer", async () => {
    expect((await make("openai", "mock-image-model")).subarray(0, 4)).toEqual(PNG);
    const sent = listRequests({ service: "openai" }).at(-1)!;
    expect(sent.path).toBe("/v1/images/generations");
    expect(sent.body).toEqual({
      model: "mock-image-model",
      prompt: "A hill",
      size: "1536x864",
      quality: "medium",
      output_format: "jpeg",
    });
  });

  it("OpenRouter: asks at its own address and only for the shape", async () => {
    expect((await make("openrouter", "mock/picture")).subarray(0, 4)).toEqual(PNG);
    const sent = listRequests({ service: "openrouter" }).at(-1)!;
    expect(sent.path).toBe("/api/v1/images");
    expect(sent.body).toEqual({ model: "mock/picture", prompt: "A hill", aspect_ratio: "16:9" });
  });

  it("list only the models that make pictures", async () => {
    expect(await providers.openai.images!.listModels("sk-mock-ok")).toEqual(["mock-image-model"]);
    expect(await providers.openrouter.images!.listModels("sk-mock-ok")).toEqual([
      "mock/picture",
      "mock/vector",
    ]);
  });

  it("take no SVG for a cover, and no answer without a picture", async () => {
    expect(await kindOf(make("openrouter", "mock/vector"))).toBe("empty");
    const answering = (body: unknown) =>
      createAiProviders(mockAiUrls(mock.url), { fetch: async () => Response.json(body) }).openai.images!.make(
        {
          credential: "k",
          model: "m",
          prompt: "p",
        },
      );
    expect(await kindOf(answering({ data: [] }))).toBe("empty");
    expect(await kindOf(answering({ data: [{ url: "https://pictures.example.com/1.png" }] }))).toBe("empty");
    expect(await kindOf(answering({ data: [{ b64_json: "bm90IGEgcGljdHVyZQ==" }] }))).toBe("empty");
  });

  it.each<[string, AiErrorKind]>([
    ["sk-wrong", "invalid_key"],
    ["sk-mock-nocredit", "no_credit"],
    ["sk-mock-noaccess", "not_allowed"],
    ["sk-mock-ratelimit", "rate_limited"],
  ])("report the key %s as %s", async (key, kind) => {
    expect(await kindOf(make("openai", "mock-image-model", key))).toBe(kind);
    expect(await kindOf(make("openrouter", "mock/picture", key))).toBe(kind);
  });

  it("tell a refused picture and an unknown model apart", async () => {
    expect(await kindOf(make("openai", "mock-image-model", "sk-mock-blocked"))).toBe("rejected");
    expect(await kindOf(make("openai", "missing-model"))).toBe("model_unavailable");
    expect(await kindOf(make("openrouter", "missing-model"))).toBe("model_unavailable");
  });
});

describe("the provider for a person's covers", () => {
  const models = (openai: string | null, openrouter: string | null): ImageModelSettings => ({
    openai,
    openrouter,
  });
  const own = (...ids: (typeof AI_PROVIDER_IDS)[number][]) => ({
    inUse: ids[0] ?? null,
    connected: ids.map((provider) => ({ provider, checkedAt: new Date(0), model: null })),
  });

  it("is the one used last that has a picture model, whatever provider writes their texts", () => {
    expect(coverProvider(own("anthropic", "openrouter", "openai"), models("a", "b"))).toEqual({
      provider: "openrouter",
      hasModel: true,
    });
    expect(coverProvider(own("openrouter", "openai"), models("a", null))).toEqual({
      provider: "openai",
      hasModel: true,
    });
  });

  it("is named without a model when none is chosen, and is nobody without a key that can make pictures", () => {
    expect(coverProvider(own("openai"), models(null, null))).toEqual({ provider: "openai", hasModel: false });
    expect(coverProvider(own("anthropic", "glm"), models("a", "b"))).toBeNull();
  });
});
