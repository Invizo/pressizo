/** Where each AI provider lives behind the mock server at `base`: the path of the real address, after the service's name. */
export const mockAiUrls = (base: string) => ({
  anthropic: `${base}/anthropic/v1`,
  openai: `${base}/openai/v1`,
  deepseek: `${base}/deepseek`,
  glm: `${base}/zai/api/paas/v4`,
  commandcode: `${base}/commandcode/provider/v1`,
  openrouter: `${base}/openrouter/api/v1`,
});
