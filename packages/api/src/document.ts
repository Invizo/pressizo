import { neededScopes } from "@studio/core/tools/scopes";
import { CATALOGUE } from "./catalogue";
import type { Area, Operation } from "./operation";
import { schemasOf, type JsonSchema } from "./schema";
import { UPLOAD_PATH, UPLOAD_RULE } from "./upload";

/** The list of operations in docs/api-and-mcp.md. A test compares the file with this, so the two cannot differ. */

const HEADINGS: Partial<Record<Area, string>> = {
  studio: "The Studio itself",
  blog: "Blog",
  social: "Social posts",
  plan: "Ideas and writing skills",
  docs: "Docs",
  tables: "Tables in Docs",
  tasks: "Projects and tasks",
  accounts: "Accounts",
  files: "Files",
};

const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** An example of a link or a tag in a description is text for the reader, not a link or a tag of this page. */
const asText = (text: string): string => text.replace(/\]\(/g, "]\\(").replace(/<(?=[a-z/])/gi, "\\<");

function typeOf(schema: JsonSchema): string {
  const {
    enum: values,
    const: only,
    anyOf,
    items,
  } = schema as JsonSchema & {
    enum?: unknown[];
    const?: unknown;
    anyOf?: JsonSchema[];
    items?: JsonSchema;
  };
  if (values) return values.map((v) => `\`${String(v)}\``).join(", ");
  if (only !== undefined) return `\`${String(only)}\``;
  if (anyOf) return [...new Set(anyOf.map(typeOf))].join(" or ");
  if (schema.type === "array") return `list of ${items ? typeOf(items) : "values"}`;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type ?? "value"];
  return types.map((t) => (t === "null" ? "null" : t === "integer" ? "number" : t)).join(" or ");
}

const permissionText = (permissions: Operation["permissions"]): string =>
  permissions ? `permission ${permissions.map((p) => `\`${p}\``).join(" or ")}` : "for every member";

const scopeText = (operation: Operation): string => {
  const scopes = neededScopes(operation).map((s) => `\`${s}\``);
  return `${scopes.length === 1 ? "scope" : "scopes"} ${scopes.join(" and ")}`;
};

function describeOperation(operation: Operation): string {
  const { input } = schemasOf(operation);
  const required = new Set(input.required ?? []);
  const fields = Object.entries(input.properties ?? {});
  const effect = operation.marks.public
    ? " The public can see the result."
    : operation.marks.destructive
      ? " It removes or replaces something."
      : "";
  return [
    `#### \`${operation.name}\``,
    "",
    `\`${operation.http.method} /api/v1${operation.http.path}\`, ${scopeText(operation)}, ${permissionText(operation.permissions)}.${effect}`,
    "",
    asText(operation.description),
    ...(fields.length === 0
      ? []
      : [
          "",
          "| Field | Type | What it is |",
          "| --- | --- | --- |",
          ...fields.map(
            ([name, schema]) =>
              `| \`${name}\`${required.has(name) ? "" : " (optional)"} | ${cell(typeOf(schema))} | ${cell(
                asText(String(schema.description ?? "")),
              )} |`,
          ),
        ]),
  ].join("\n");
}

export function operationsDocument(catalogue: readonly Operation[] = CATALOGUE): string {
  return (Object.keys(HEADINGS) as Area[])
    .map((area) => ({ area, operations: catalogue.filter((o) => o.area === area) }))
    .filter(({ operations }) => operations.length > 0)
    .map(({ area, operations }) =>
      [
        `### ${HEADINGS[area]}`,
        ...operations.map(describeOperation),
        ...(area === "files"
          ? [
              `#### \`${UPLOAD_RULE.name}\` (REST only)\n\n\`POST /api/v1${UPLOAD_PATH}\`, scope \`${UPLOAD_RULE.scope}\`, ${permissionText(UPLOAD_RULE.permissions)}.\n\nUploads a file as the raw request body, up to the size limits of the browser upload. The headers \`x-app\` (an app's slug, or \`company\`) and \`x-file-name\` are required, \`x-description\` is optional. URL encode the name and the description.`,
            ]
          : []),
      ].join("\n\n"),
    )
    .join("\n\n");
}
