import { PLAN_INSTRUCTION } from "../ai/instructions";
import { parseIdeaList, parseOutline } from "./outline";
import { expect, it } from "vitest";
import { mockCompletion } from "../../../../tools/mock-servers/src/openai/openai";

it("answers an outline and a list of ideas in the shape the Studio reads", () => {
  for (const action of ["blog_outline", "social_outline"] as const)
    expect(parseOutline(mockCompletion(PLAN_INSTRUCTION[action], "Count stock\n\nApp: Gridora"))[0]).toEqual({
      heading: "Open with Count stock",
      note: "Say why it matters.",
    });
  expect(parseIdeaList(mockCompletion(PLAN_INSTRUCTION.idea_list, "stock counts"))).toHaveLength(3);
});
