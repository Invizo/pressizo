import { admitCall, type ToolCaller } from "@studio/core/tools/guard";
import { neededScopes, TOOL_SCOPES } from "@studio/core/tools/scopes";
import { errorResponse, challenge } from "./answers";
import { MAX_JSON_BYTES, readLimited } from "./body";
import { CATALOGUE } from "./catalogue";
import type { HttpMethod, Operation, StudioDeps } from "./operation";
import { failure, runOperation, type CallResult } from "./run";
import { pathParams, schemasOf, type JsonSchema } from "./schema";
import { inTurn, MAX_UPLOAD_BYTES, uploadFile, uploadOperation, UPLOAD_PATH, UPLOAD_RULE } from "./upload";

/** The REST API: finds the operation for a method and path, builds its input and answers in one shape. */

export const REPEAT_HEADER = "idempotency-key";

export const REST_MESSAGES = {
  notFound: "There is nothing at this address. The API description lists every address.",
  method: (allowed: string) => `This address does not take that method. It takes ${allowed}.`,
  json: "The body is not a JSON object.",
  tooLarge: "The body is too large.",
  uploadsRunning: "Two files of this tool are being uploaded already. Send the next one when one is done.",
} as const;

type Match = { operation: Operation; params: Record<string, string> };

function matchPath(template: string, path: string): Record<string, string> | null {
  const want = template.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (name) {
      if (!got[i]) return null;
      try {
        params[name] = decodeURIComponent(got[i]!);
      } catch {
        return null;
      }
    } else if (part !== got[i]) return null;
  }
  return params;
}

/** Fixed parts win over `{id}`, so /social-posts/check is never read as a post called "check". */
export function findOperation(
  method: string,
  path: string,
  catalogue: readonly Operation[] = CATALOGUE,
): { match: Match } | { allowed: HttpMethod[] } {
  const matches = catalogue
    .flatMap((operation) => {
      const params = matchPath(operation.http.path, path);
      return params ? [{ operation, params }] : [];
    })
    .sort((a, b) => Object.keys(a.params).length - Object.keys(b.params).length);
  const match = matches.find((m) => m.operation.http.method === method);
  return match ? { match } : { allowed: [...new Set(matches.map((m) => m.operation.http.method))] };
}

/** Query values are text. The operation's own schema says which of them are numbers, switches or lists. */
export function queryInput(operation: Operation, query: URLSearchParams): Record<string, unknown> {
  const fields = schemasOf(operation).input.properties ?? {};
  const one = (schema: JsonSchema | undefined, value: string): unknown => {
    const type = schema?.type;
    const is = (name: string) => type === name || (Array.isArray(type) && type.includes(name));
    if ((is("integer") || is("number")) && value.trim() !== "" && !Number.isNaN(Number(value)))
      return Number(value);
    if (is("boolean") && (value === "true" || value === "false")) return value === "true";
    if (is("object"))
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    return value;
  };
  const input: Record<string, unknown> = {};
  for (const name of new Set(query.keys())) {
    const schema = fields[name];
    const values = query.getAll(name);
    input[name] =
      schema?.type === "array"
        ? values.map((v) => one(schema.items as JsonSchema | undefined, v))
        : one(schema, values.at(-1)!);
  }
  return input;
}

const answer = (result: CallResult, studio: StudioDeps, caller: ToolCaller): Response => {
  if (result.ok) return Response.json(result.data, { status: 200, headers: { "cache-control": "no-store" } });
  // Only an app that signed in can ask its member for more; a token is as it was made.
  const headers: Record<string, string> =
    result.scope && caller.credential.kind === "app"
      ? {
          "www-authenticate": challenge(
            studio.appUrl,
            { code: "insufficient_scope", message: result.error.message },
            [...caller.credential.scopes, result.scope],
          ),
        }
      : {};
  return errorResponse(result, headers);
};

/** `path` is what comes after /api/v1, starting with a slash. The route has called `guardTool` already. */
export async function handleRest(
  studio: StudioDeps,
  caller: ToolCaller,
  request: Request,
  path: string,
  catalogue: readonly Operation[] = CATALOGUE,
): Promise<Response> {
  const repeatKey = request.headers.get(REPEAT_HEADER);
  if (path === UPLOAD_PATH) {
    if (request.method !== "POST") return wrongMethod(["POST"]);
    // Asked and counted before the file is read, so a refused tool cannot keep the server busy with 200 MB.
    const refusal = await admitCall(studio.auth, caller, UPLOAD_RULE);
    if (refusal)
      return answer(failure(refusal.status, refusal.code, refusal.message, refusal), studio, caller);
    const response = await inTurn(caller.credential.id, async () => {
      const bytes = await readLimited(request, MAX_UPLOAD_BYTES);
      if (!bytes) return errorResponse(failure(413, "too_large", REST_MESSAGES.tooLarge));
      return answer(await uploadFile(studio, caller, request.headers, bytes, repeatKey), studio, caller);
    });
    return (
      response ??
      errorResponse(failure(429, "rate_limited", REST_MESSAGES.uploadsRunning, { retryAfterSeconds: 5 }))
    );
  }
  const found = findOperation(request.method, path, catalogue);
  if (!("match" in found))
    return found.allowed.length > 0
      ? wrongMethod(found.allowed)
      : errorResponse(failure(404, "not_found", REST_MESSAGES.notFound));
  const { operation, params } = found.match;
  let input: Record<string, unknown>;
  if (request.method === "GET" || request.method === "DELETE") {
    input = queryInput(operation, new URL(request.url).searchParams);
  } else {
    const bytes = await readLimited(request, MAX_JSON_BYTES);
    if (!bytes) return errorResponse(failure(413, "too_large", REST_MESSAGES.tooLarge));
    const body = parseObject(bytes);
    if (!body) return errorResponse(failure(400, "invalid_input", REST_MESSAGES.json));
    input = body;
  }
  // The address names the item; a different ID in the body cannot replace it.
  return answer(
    await runOperation(studio, caller, operation, { ...input, ...params }, repeatKey),
    studio,
    caller,
  );
}

function wrongMethod(allowed: string[]): Response {
  const list = [...allowed].sort().join(", ");
  return errorResponse(failure(405, "method_not_allowed", REST_MESSAGES.method(list)), { allow: list });
}

function parseObject(bytes: Buffer): Record<string, unknown> | null {
  if (bytes.length === 0) return {};
  try {
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// The API description

const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message", "requestId"],
      properties: {
        code: { type: "string", description: "Stays the same within version 1." },
        message: { type: "string", description: "What went wrong and what to do, for a person." },
        requestId: { type: ["string", "null"], description: "Name it when you ask for help." },
        problems: {
          type: "array",
          items: {
            type: "object",
            required: ["message"],
            properties: {
              field: { type: "string" },
              network: { type: "string" },
              message: { type: "string" },
            },
          },
        },
      },
    },
  },
} as const;

const repeatHeader = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  description:
    "Your own key for this call, 8 to 100 characters. The same key with the same content within 24 hours returns the first answer without acting again.",
  schema: { type: "string", minLength: 8, maxLength: 100 },
} as const;

/** OpenAPI 3.1, made from the catalogue: an operation or field that is added there appears here by itself. */
export function openApi(appUrl: string, catalogue: readonly Operation[] = CATALOGUE) {
  const paths: Record<string, Record<string, unknown>> = {};
  const failures = { default: { $ref: "#/components/responses/Error" } };
  const secured = (scopes: string[]) => [{ token: [] }, { app: scopes }];
  for (const operation of catalogue) {
    const { method, path } = operation.http;
    const { input, output } = schemasOf(operation);
    const inPath = pathParams(operation);
    const required = new Set(input.required ?? []);
    const { properties = {}, ...rest } = input;
    const others = Object.entries(properties).filter(([name]) => !inPath.includes(name));
    const parameter = (name: string, where: "path" | "query") => {
      const { description, ...schema } = properties[name]!;
      return {
        name,
        in: where,
        required: where === "path" || required.has(name),
        ...(description ? { description } : {}),
        schema,
      };
    };
    const inQuery = method === "GET" || method === "DELETE";
    const bodyRequired = others.some(([name]) => required.has(name));
    (paths[path] ??= {})[method.toLowerCase()] = {
      operationId: operation.name,
      tags: [operation.area],
      summary: operation.title,
      description: operation.description,
      security: secured(neededScopes(operation)),
      parameters: [
        ...inPath.map((name) => parameter(name, "path")),
        ...(inQuery ? others.map(([name]) => parameter(name, "query")) : []),
        ...(operation.scope === "read" ? [] : [repeatHeader]),
      ],
      ...(inQuery || others.length === 0
        ? {}
        : {
            requestBody: {
              required: bodyRequired,
              content: {
                "application/json": {
                  schema: {
                    ...rest,
                    properties: Object.fromEntries(others),
                    required: [...required].filter((name) => !inPath.includes(name)),
                  },
                },
              },
            },
          }),
      responses: {
        "200": { description: "Done.", content: { "application/json": { schema: output } } },
        ...failures,
      },
    };
  }
  paths[UPLOAD_PATH] = { post: uploadDescription(secured, failures) };
  return {
    openapi: "3.1.0",
    info: {
      title: "Pressizo API",
      version: "1.0.0",
      description:
        "The same operations as the Studio's MCP tools. Every call acts for one member, with that member's permissions, the scopes of the token and the workspace's settings for tools.",
    },
    servers: [{ url: new URL("/api/v1", appUrl).href }],
    paths,
    components: {
      securitySchemes: {
        token: {
          type: "http",
          scheme: "bearer",
          description: "An access token from the Studio, made on the page API under Scripts.",
        },
        app: {
          type: "oauth2",
          flows: {
            authorizationCode: {
              authorizationUrl: new URL("/oauth/authorize", appUrl).href,
              tokenUrl: new URL("/oauth/token", appUrl).href,
              refreshUrl: new URL("/oauth/token", appUrl).href,
              scopes: Object.fromEntries(TOOL_SCOPES.map((s) => [s, s])),
            },
          },
        },
      },
      responses: {
        Error: {
          description:
            "The call was refused or failed. 400 wrong input, 401 no valid token, 403 not allowed, 404 not found, 409 changed meanwhile or already running, 429 too many calls (see Retry-After).",
          content: { "application/json": { schema: errorSchema } },
        },
      },
    },
  };
}

function uploadDescription(secured: (scopes: string[]) => unknown, failures: object) {
  return {
    operationId: UPLOAD_RULE.name,
    tags: ["files"],
    summary: "Upload a file",
    description:
      "Uploads an image or video as the raw request body, with the same types and sizes as an upload in the browser. Location data is removed.",
    security: secured([UPLOAD_RULE.scope]),
    parameters: [
      {
        name: "x-app",
        in: "header",
        required: true,
        description:
          'An app\'s slug for a file of that app only, or "company" for a file that every app shares.',
        schema: { type: "string" },
      },
      {
        name: "x-file-name",
        in: "header",
        required: true,
        description: "The file's name, URL encoded.",
        schema: { type: "string" },
      },
      {
        name: "x-description",
        in: "header",
        required: false,
        description: "What the picture shows, URL encoded.",
        schema: { type: "string" },
      },
      repeatHeader,
    ],
    requestBody: {
      required: true,
      content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
    },
    responses: {
      "200": {
        description: "Uploaded.",
        content: { "application/json": { schema: schemasOf(uploadOperation(Buffer.alloc(0))).output } },
      },
      ...failures,
    },
  };
}
