import type { AiModelList } from "@studio/core/ai/catalogue";
import { describe, expect, it } from "vitest";
import { modelGroups } from "./model-list";

const list = (...models: string[]): AiModelList => ({ models, typed: true, note: null });
const lists = {
  openai: list("gpt-large", "gpt-small"),
  openrouter: list("anthropic/claude-x", "openai/gpt-large"),
};
const connected = ["openai", "openrouter"] as const;
const found = (search: string) => modelGroups(connected, lists, search).map((g) => [g.provider, ...g.models]);

describe("modelGroups", () => {
  it("shows every model of every connected provider before a search", () => {
    expect(found("")).toEqual([
      ["openai", "gpt-large", "gpt-small"],
      ["openrouter", "anthropic/claude-x", "openai/gpt-large"],
    ]);
  });

  it("finds by parts of the id and by the provider's name, in any order and case", () => {
    expect(found("large GPT")).toEqual([
      ["openai", "gpt-large"],
      ["openrouter", "openai/gpt-large"],
    ]);
    expect(found("openrouter claude")).toEqual([["openrouter", "anthropic/claude-x"]]);
  });

  it("offers the typed id where a provider lists nothing like it", () => {
    const groups = modelGroups(["deepseek"], { deepseek: list("deepseek-a") }, " deepseek-next ");
    expect(groups[0]).toMatchObject({ models: [], typed: "deepseek-next" });
    expect(modelGroups(["deepseek"], { deepseek: list("deepseek-a") }, "deepseek-a")[0]?.typed).toBeNull();
    expect(modelGroups(["deepseek"], { deepseek: list("deepseek-a") }, "not an id")).toEqual([]);
  });

  it("offers no typed id where the server fixes the model", () => {
    const fixed = { models: ["gpt-large"], typed: false, note: "Fixed." };
    expect(modelGroups(["openai"], { openai: fixed }, "other")[0]).toMatchObject({
      typed: null,
      note: "Fixed.",
    });
  });

  it("keeps a provider that is loading or has a note", () => {
    const groups = modelGroups(
      ["openai", "commandcode"],
      { commandcode: { models: null, typed: true, note: "No list." } },
      "",
    );
    expect(groups).toMatchObject([
      { provider: "openai", loading: true },
      { provider: "commandcode", loading: false, note: "No list.", typed: null },
    ]);
  });
});
