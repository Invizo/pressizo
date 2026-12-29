import { PERMISSIONS } from "@studio/core/rbac/permissions";
import { describe, expect, it } from "vitest";
import { EVERYTHING } from "../catalogue";
import { schemasOf } from "../schema";
import { assistantCaller, assistantOperations } from "./caller";
import { meant, MORE_TOOLS, shownTools, toolsOf, USE_TOOL } from "./more";

const operationsFor = (permissions: readonly string[]) =>
  assistantOperations(
    assistantCaller(
      {
        member: { id: "m", email: "m@example.com", name: "M", appScope: null },
        role: { id: "r", key: null, name: "Role", permissions: [...permissions] },
      },
      null,
    ),
  );
const owner = operationsFor(PERMISSIONS);
const names = (tools: { name: string }[]) => tools.map((t) => t.name);

describe("the tools of the assistant", () => {
  it("are few enough for every provider, and reach everything the person may do", () => {
    const tools = toolsOf(owner);
    // Providers take at most 128. What is left is for the parts that come.
    expect(tools.length).toBeLessThanOrEqual(100);
    const more = tools.find((t) => t.name === MORE_TOOLS)!;
    const { area } = more.input.properties as { area: { enum: string[] } };
    const behind = area.enum.flatMap((a) =>
      (shownTools(owner, JSON.stringify({ area: a })) as { tools: { name: string }[] }).tools.map(
        (t) => t.name,
      ),
    );
    const own = names(tools).filter((name) => name !== MORE_TOOLS && name !== USE_TOOL);
    expect([...own, ...behind].sort()).toEqual(owner.map((o) => o.name).sort());
    // The person's words lead to a tool behind it only when its name for people stands there.
    for (const name of behind)
      expect(more.description).toContain(EVERYTHING.find((o) => o.name === name)!.title);
  });

  it("show the input of what stands behind, and only what the person may do", () => {
    const shown = shownTools(owner, '{"area":"docs"}') as {
      tools: { name: string; input: object; changesSomething: boolean }[];
    };
    const move = shown.tools.find((t) => t.name === "move_doc")!;
    expect(move).toMatchObject({
      changesSomething: true,
      input: schemasOf(EVERYTHING.find((o) => o.name === "move_doc")!).input,
    });
    const writer = operationsFor(["blog.view", "blog.write", "marketing.docs", "ai.use"]);
    expect(JSON.stringify(shownTools(writer, '{"area":"docs"}'))).not.toContain("lock_doc");
    const viewer = operationsFor(["blog.view", "ai.use"]);
    const more = toolsOf(viewer).find((t) => t.name === MORE_TOOLS)!;
    // Their own settings and their own programs, which need no permission. Nothing about the team or the workspace.
    expect((more.input.properties as { area: { enum: string[] } }).area.enum.sort()).toEqual([
      "connections",
      "my_account",
    ]);
    expect(JSON.stringify(shownTools(viewer, '{"area":"connections"}'))).not.toContain(
      "create_member_connections",
    );
    for (const input of ['{"area":"docs"}', '{"area":"team"}', '{"area":1}', "{}", "[", "null"])
      expect(shownTools(viewer, input)).toBeNull();
  });

  it("take a call from inside use_tool, also when a model writes its input as text", () => {
    const call = (input: string) => ({ id: "1", name: USE_TOOL, input });
    const wanted = { id: "1", name: "pin_doc", input: '{"id":"x","pinned":true}' };
    expect(meant(call('{"tool":"pin_doc","input":{"id":"x","pinned":true}}'))).toEqual(wanted);
    expect(meant(call(JSON.stringify({ tool: "pin_doc", input: wanted.input })))).toEqual(wanted);
    expect(meant(call('{"tool":"list_doc_templates"}')).input).toBe("{}");
    expect(meant(call("{broken")).name).toBe(USE_TOOL);
    expect(meant({ id: "1", name: "get_doc", input: "{}" }).name).toBe("get_doc");
  });
});
