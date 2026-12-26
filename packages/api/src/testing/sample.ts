import { z } from "zod";
import { operation, OperationError, pageInput, pageOf, pageOutput, type Operation } from "../operation";

/** A small catalogue for testing the two ways in, so those tests do not depend on the real operations. */
export function sampleCatalogue() {
  const state = { runs: 0, hold: null as Promise<void> | null, items: [{ id: "a1", at: 1 }] };
  const catalogue: Operation[] = [
    operation({
      name: "list_items",
      title: "List items",
      description: "Lists the items.",
      area: "studio",
      scope: "read",
      permissions: ["blog.view"],
      http: { method: "GET", path: "/items" },
      marks: { destructive: false, public: false },
      input: z.strictObject({
        ...pageInput,
        limit: z.number().int().min(1).max(100).default(50).describe("How many."),
        tags: z.array(z.string()).optional().describe("Only with one of these."),
        open: z.boolean().optional().describe("Only open ones."),
      }),
      output: z.object({ ids: z.array(z.string()), seen: z.string(), ...pageOutput }),
      run: async (_ctx, input) => {
        const page = pageOf(state.items, (i) => `${String(i.at).padStart(6, "0")}|${i.id}`, input);
        return {
          ids: page.items.map((i) => i.id),
          nextCursor: page.nextCursor,
          seen: JSON.stringify({ tags: input.tags, open: input.open }),
        };
      },
    }),
    operation({
      name: "create_item",
      title: "Create an item",
      description: "Creates an item.",
      area: "studio",
      scope: "write",
      permissions: ["blog.write"],
      http: { method: "POST", path: "/items" },
      marks: { destructive: false, public: false },
      input: z.strictObject({ title: z.string().min(1).describe("The title.") }),
      output: z.object({ id: z.string() }),
      run: async (_ctx, input) => {
        state.runs++;
        await state.hold;
        if (input.title === "refuse") throw new OperationError(409, "conflict", "Read it again.");
        if (input.title === "break") throw new Error("secret detail in a stack trace");
        return { id: `item-${state.runs}` };
      },
    }),
    operation({
      name: "show_item",
      title: "Show an item",
      description: "Makes an item visible.",
      area: "studio",
      scope: "publish",
      permissions: ["blog.publish"],
      http: { method: "POST", path: "/items/{id}/show" },
      marks: { destructive: false, public: true },
      input: z.strictObject({ id: z.string().describe("The item.") }),
      output: z.object({ id: z.string() }),
      run: async (_ctx, input) => ({ id: input.id }),
    }),
    operation({
      name: "delete_item",
      title: "Delete an item",
      description: "Deletes an item.",
      area: "studio",
      scope: "write",
      permissions: ["blog.delete"],
      http: { method: "DELETE", path: "/items/{id}" },
      marks: { destructive: true, public: false },
      input: z.strictObject({ id: z.string().describe("The item.") }),
      output: z.object({ id: z.string() }),
      run: async (_ctx, input) => ({ id: input.id }),
    }),
  ];
  return { catalogue, state };
}
