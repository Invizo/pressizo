import { AI_PROVIDERS, isModelId, type AiModelList, type AiProviderId } from "@studio/core/ai/catalogue";

export type ModelGroup = {
  provider: AiProviderId;
  name: string;
  models: string[];
  /** The searched words as a model id, where the provider has none like it in its list. */
  typed: string | null;
  loading: boolean;
  note: string | null;
};

/** What the model menu shows for a search. A provider without anything to show is left out. */
export function modelGroups(
  connected: readonly AiProviderId[],
  lists: Partial<Record<AiProviderId, AiModelList>>,
  search: string,
): ModelGroup[] {
  const typed = search.trim();
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return connected
    .map((provider): ModelGroup => {
      const list = lists[provider];
      const { name } = AI_PROVIDERS[provider];
      const models = (list?.models ?? []).filter((id) => {
        const text = `${name} ${id}`.toLowerCase();
        return words.every((word) => text.includes(word));
      });
      return {
        provider,
        name,
        models,
        typed: list?.typed && models.length === 0 && isModelId(typed) ? typed : null,
        loading: !list,
        note: list?.note ?? null,
      };
    })
    .filter((group) => group.models.length > 0 || group.typed || group.loading || group.note);
}
