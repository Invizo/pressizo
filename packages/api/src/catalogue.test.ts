import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS } from "@studio/core/rbac/permissions";
import { narrow } from "@studio/core/tools/bearer";
import { TOOL_SCOPES } from "@studio/core/tools/scopes";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LABELS, TARGETS } from "./assistant/about";
import { LEFT_OUT } from "./assistant/caller";
import { CATALOGUE, EVERYTHING } from "./catalogue";
import { operationsDocument } from "./document";
import type { Operation } from "./operation";
import { REPEAT_FIELD } from "./mcp";
import { pathParams, schemasOf } from "./schema";
import { sampleCatalogue } from "./testing/sample";

/**
 * Operations that change drafts with the write scope and only sometimes something visible. Each asks for publishing
 * itself in that case; its own tests show that without it a visible post stays as it is.
 */
const PUBLIC_ONLY_SOMETIMES = [
  "describe_file",
  "save_post", // a post that is on the site
  "restore_post_version", // a post that is on the site
  "delete_post", // a post that is on the site
  "undelete_post", // a version that was visible
  "queue_social_post", // waits for a person's approval without it
  "move_post_to_app", // a post that is on the site
  "set_my_bio", // a website that shows authors
];

/** What is missing or wrong in an operation, in words. An operation is ready when this is empty. */
function problems(operation: Operation): string[] {
  const { name, title, description, scope, only, permissions, marks, http, input, output } = operation;
  const found: string[] = [];
  const need = (ok: unknown, what: string) => ok || found.push(`${name}: ${what}`);
  need(/^[a-z]+(_[a-z]+)*$/.test(name) && name.length <= 64, "the name is lower case words with underscores");
  need(title?.trim(), "a title");
  need(description?.trim().endsWith("."), "a description in full sentences");
  need(!/\u2014/.test(title + description), "no em dash");
  need(TOOL_SCOPES.includes(scope), "a scope");
  // null says that every member may call it, which is right only for what is about the caller themself.
  need(
    permissions === null
      ? scope === "read" || only === "assistant"
      : permissions?.length && permissions.every((p) => PERMISSIONS.includes(p)),
    "a permission that exists",
  );
  need(typeof marks?.destructive === "boolean" && typeof marks.public === "boolean", "marks");
  need(input instanceof z.ZodObject && output instanceof z.ZodObject, "an input and an output");
  if (!(input instanceof z.ZodObject && output instanceof z.ZodObject)) return found;
  const schema = schemasOf(operation).input;
  const fields = schema.properties ?? {};
  need(schema.additionalProperties === false, "an input that refuses unknown fields");
  need(!(REPEAT_FIELD in fields), "no field of its own called repeatKey");
  for (const [field, value] of Object.entries(fields)) need(value.description, `a description of ${field}`);
  for (const param of pathParams(operation)) {
    need(param in fields, `the path's ${param} in the input`);
    need(schema.required?.includes(param), `the path's ${param} is required`);
  }
  need(scope !== "read" || http.method === "GET" || !marks?.destructive, "reading destroys nothing");
  need(scope === "read" || http.method !== "GET", "a change is not a GET");
  need(
    !marks?.public || scope === "publish" || PUBLIC_ONLY_SOMETIMES.includes(name),
    "what the public sees needs the publish scope",
  );
  return found;
}

describe("the catalogue", () => {
  it("holds only complete operations", () => {
    expect(CATALOGUE.length).toBeGreaterThan(30);
    expect(EVERYTHING.flatMap(problems)).toEqual([]);
    expect(sampleCatalogue().catalogue.flatMap(problems)).toEqual([]);
  });

  it("has every name and every address once", () => {
    const names = EVERYTHING.map((o) => o.name);
    expect(names).toEqual([...new Set(names)]);
    const addresses = EVERYTHING.map((o) => `${o.http.method} ${o.http.path.replace(/\{\w+\}/g, "{}")}`);
    expect(addresses).toEqual([...new Set(addresses)]);
  });

  it("lets everybody change without a permission only what is their own", () => {
    const free = EVERYTHING.filter((o) => o.permissions === null && o.scope !== "read");
    expect([...new Set(free.map((o) => o.area))].sort()).toEqual(["connections", "my_account"]);
  });

  it("asks for no permission that no tool can hold", () => {
    const everything = narrow(
      {
        member: { appScope: null },
        role: { permissions: [...PERMISSIONS] },
      } as never,
      TOOL_SCOPES,
      { access: "everyone", readOnly: false, publishing: true },
    );
    for (const operation of CATALOGUE)
      expect(
        operation.permissions?.some((p) => everything.role.permissions.includes(p)) ?? true,
        operation.name,
      ).toBe(true);
  });

  it("the check itself notices an incomplete operation", () => {
    const good = sampleCatalogue().catalogue[1]!;
    for (const change of [
      { scope: undefined },
      { permissions: [] },
      { permissions: ["blog.everything"] },
      { marks: undefined },
      { input: undefined },
      { output: undefined },
      { description: "" },
      { input: z.strictObject({ title: z.string() }) },
      { input: z.object({ title: z.string().describe("x") }) },
      { http: { method: "GET", path: "/items" } },
      { http: { method: "POST", path: "/items/{id}" } },
    ])
      expect(problems({ ...good, ...change } as never), JSON.stringify(change)).not.toEqual([]);
  });
});

describe("the cards of the assistant", () => {
  const changes = EVERYTHING.filter((o) => o.scope !== "read" && !LEFT_OUT.has(o.name));

  it("have a word for every value they can show", () => {
    const quiet = new Set(["revision", "draft"]);
    const unnamed = changes.flatMap((operation) => {
      const schema = schemasOf(operation).input;
      const inside = Object.keys(schema.properties?.draft?.properties ?? {});
      const left = new Set([...pathParams(operation), ...quiet]);
      return [...Object.keys(schema.properties ?? {}), ...inside]
        .filter((field) => !left.has(field) && !(field in LABELS))
        .map((field) => `${operation.name}: ${field}`);
    });
    expect(unnamed).toEqual([]);
  });

  it("know the item of every change that is made to one", () => {
    const unknown = changes.filter(
      ({ http }) =>
        http.path.includes("{") && !TARGETS.some(([start]) => `${http.path}/`.startsWith(`${start}/`)),
    );
    expect(unknown.map((o) => o.name)).toEqual([]);
  });
});

describe("the description of an answer", () => {
  it("lets a later version add a field: a program keeps the description it read when it started", () => {
    const closed = EVERYTHING.filter((o) =>
      JSON.stringify(schemasOf(o).output).includes('"additionalProperties":false'),
    );
    expect(closed.map((o) => o.name)).toEqual([]);
    // What is sent to the Studio stays strict, so a misspelt field is refused and not ignored.
    expect(EVERYTHING.every((o) => schemasOf(o).input.additionalProperties === false)).toBe(true);
  });
});

describe("docs/api-and-mcp.md", () => {
  const file = join(import.meta.dirname, "../../../docs/api-and-mcp.md");
  const [start, end] = ["<!-- operations: written from the catalogue -->", "<!-- end of the operations -->"];

  it("writes examples of links and tags as text, so the page shows them instead of a broken link", () => {
    const outsideCode = operationsDocument().replace(/`[^`\n]*`/g, "");
    expect(outsideCode).not.toMatch(/\]\(/);
    expect(outsideCode).not.toMatch(/(^|[^\\])<[a-z/]/m);
  });

  it("lists exactly the operations of the catalogue", () => {
    const text = readFileSync(file, "utf8");
    const from = text.indexOf(start) + start.length;
    const to = text.indexOf(end);
    expect(from).toBeGreaterThan(start.length);
    expect(to).toBeGreaterThan(from);
    const wanted = `\n\n${operationsDocument()}\n\n`;
    if (process.env.UPDATE_DOCS === "1") writeFileSync(file, text.slice(0, from) + wanted + text.slice(to));
    else
      expect(
        text.slice(from, to),
        "write it again with: UPDATE_DOCS=1 pnpm exec vitest run --project unit packages/api/src/catalogue.test.ts",
      ).toBe(wanted);
  });
});
