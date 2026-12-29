import type { AgentCall, AgentTool } from "@studio/core/ai/provider";
import type { Area, Operation } from "../operation";
import { schemasOf } from "../schema";

/**
 * The assistant can do everything its member can do, which is more than a provider takes as tools in one request (128)
 * and more than a model reads well. What people ask for most is a tool of its own. The rest stands behind two tools:
 * `more_tools` shows what there is in an area, `use_tool` does one of it. So the tools stay the same for a whole chat,
 * however many the Studio gets; a provider's cache and a model's thinking depend on that.
 */
export const MORE_TOOLS = "more_tools";
export const USE_TOOL = "use_tool";
export const TITLES: Record<string, string> = {
  [MORE_TOOLS]: "See what else can be done",
  [USE_TOOL]: "Use another tool",
};

/** Areas whose operations are tools of their own, but for those only the assistant has and the seldom ones. */
const WHOLE: readonly Area[] = ["studio", "blog", "social", "plan", "files", "accounts"];
/** From the other areas, what stands in nearly every request about them. */
const OFTEN = new Set([
  "list_docs",
  "get_doc",
  "create_doc",
  "update_doc",
  "add_to_doc",
  "get_table",
  "list_table_rows",
  "add_table_rows",
  "change_table_rows",
  "list_projects",
  "find_tasks",
  "get_project",
  "list_my_tasks",
  "get_task",
  "create_task",
  "update_task",
]);
const SELDOM = new Set([
  "take_post_back",
  "move_post_to_app",
  "list_post_authors",
  "set_post_author",
  "duplicate_social_post",
  "delete_social_draft",
  "close_client_page",
]);

const atOnce = (o: Operation) =>
  OFTEN.has(o.name) || (WHOLE.includes(o.area) && !o.only && !SELDOM.has(o.name));
const more = (operations: readonly Operation[], area: string) =>
  operations.filter((o) => o.area === area && !atOnce(o));

/** The tools a model gets. */
export function toolsOf(operations: readonly Operation[]): AgentTool[] {
  const own = operations
    .filter(atOnce)
    .map((o) => ({ name: o.name, description: o.description, input: schemasOf(o).input }));
  const areas = [...new Set(operations.filter((o) => !atOnce(o)).map((o) => o.area))];
  if (areas.length === 0) return own;
  const inside = areas.map(
    (area) =>
      `${area}: ${more(operations, area)
        .map((o) => o.title)
        .join(", ")}.`,
  );
  return [
    ...own,
    {
      name: MORE_TOOLS,
      description: `Shows more tools of an area with their input, for ${USE_TOOL}. Look here before you say that something cannot be done. ${inside.join(" ")}`,
      input: {
        type: "object",
        properties: { area: { type: "string", enum: areas, description: "The area." } },
        required: ["area"],
        additionalProperties: false,
      },
    },
    {
      name: USE_TOOL,
      description: `Uses a tool that ${MORE_TOOLS} has shown. One that changes something waits for the person like any other.`,
      input: {
        type: "object",
        properties: {
          tool: { type: "string", description: `The tool's name, from ${MORE_TOOLS}.` },
          input: { type: "object", description: "Its input, as shown there." },
        },
        required: ["tool", "input"],
        additionalProperties: false,
      },
    },
  ];
}

/** The answer to `more_tools`, or null when there is no such area for this person. */
export function shownTools(operations: readonly Operation[], input: string): object | null {
  const area = fieldsOf(input)?.area;
  const found = typeof area === "string" ? more(operations, area) : [];
  if (found.length === 0) return null;
  return {
    tools: found.map((o) => ({
      name: o.name,
      description: o.description,
      changesSomething: o.scope !== "read",
      input: schemasOf(o).input,
    })),
  };
}

/** The call the model means: what stands in `use_tool`, or the call itself. */
export function meant(call: AgentCall): AgentCall {
  if (call.name !== USE_TOOL) return call;
  const given = fieldsOf(call.input);
  if (typeof given?.tool !== "string") return call;
  const { tool, input } = given;
  // Some models write the inner input as text.
  return { id: call.id, name: tool, input: typeof input === "string" ? input : JSON.stringify(input ?? {}) };
}

function fieldsOf(json: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
