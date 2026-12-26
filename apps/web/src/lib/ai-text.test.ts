import { describe, expect, it } from "vitest";
import { FIXED_INSTRUCTION, NO_TEXT_NOTE } from "@studio/core/ai/instructions";
import { AI_ERROR_MESSAGES } from "@studio/core/ai/provider";
import { PERMISSION_INFO } from "@studio/core/rbac/permissions";
import { aiText } from "./ai-text";

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return strings((value as (...a: never[]) => unknown)(...([] as never[])));
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

const permission = PERMISSION_INFO.find((p) => p.key === "ai.use")!;

describe("AI writing help text", () => {
  const all = [
    ...Object.values(aiText).flatMap((v) =>
      typeof v === "function" ? [(v as (...a: never[]) => string)("x" as never, 1 as never)] : [v],
    ),
    ...Object.values(FIXED_INSTRUCTION),
    ...Object.values(AI_ERROR_MESSAGES).map((message) => message("x")),
    NO_TEXT_NOTE,
    permission.label,
    permission.description,
  ];

  it("has no em dash or en dash", () => {
    for (const text of all) expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it("uses none of the banned buzzwords or generic calls to action", () => {
    for (const text of all)
      expect(text).not.toMatch(
        /\b(seamless|revolutionary|cutting[- ]edge|supercharge|magic|get started|learn more)\b/i,
      );
  });

  it("never says an error came with the key or the text", () => {
    for (const message of Object.values(AI_ERROR_MESSAGES))
      expect(message("x")).not.toMatch(/sk-|api key was/i);
  });

  it("calls the permission 'Use AI writing help'", () => {
    expect(permission.label).toBe("Use AI writing help");
    expect(strings(aiText).length).toBeGreaterThan(20);
  });
});
