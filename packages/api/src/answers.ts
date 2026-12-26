import type { ToolRefusal } from "@studio/core/tools/guard";
import { resourceMetadataUrl } from "@studio/core/tools/oauth/addresses";
import { TOOL_SCOPES, type ToolScope } from "@studio/core/tools/scopes";
import { failure, type CallResult } from "./run";

/** The WWW-Authenticate header that leads a client to the sign-in for tools. `code` is the connection's it used. */
export function challenge(
  appUrl: string,
  error: { code: "invalid_token" | "insufficient_scope"; message: string } | null,
  scopes: readonly ToolScope[],
  code: string | null = null,
): string {
  const quoted = (value: string) => `"${value.replace(/["\\]/g, "'")}"`;
  return [
    ...(error ? [`error=${quoted(error.code)}`, `error_description=${quoted(error.message)}`] : []),
    `scope=${quoted(TOOL_SCOPES.filter((s) => scopes.includes(s)).join(" "))}`,
    `resource_metadata=${quoted(resourceMetadataUrl(appUrl, code))}`,
  ]
    .join(", ")
    .replace(/^/, "Bearer ");
}

/** A failed call as an HTTP answer, in the API's one error shape. */
export function errorResponse(
  result: Extract<CallResult, { ok: false }>,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { error: result.error },
    {
      status: result.status,
      headers: {
        "cache-control": "no-store",
        ...(result.retryAfterSeconds ? { "retry-after": String(result.retryAfterSeconds) } : {}),
        ...headers,
      },
    },
  );
}

/** What `guardTool` refused, for both the API and MCP: 401 leads to the sign-in, 429 says how long to wait. */
export function refusalAnswer(
  refusal: ToolRefusal,
  appUrl: string,
  sentToken: boolean,
  code: string | null = null,
): Response {
  return errorResponse(
    failure(refusal.status, refusal.code, refusal.message, refusal),
    refusal.status === 401
      ? {
          "www-authenticate": challenge(
            appUrl,
            sentToken ? { code: "invalid_token", message: refusal.message } : null,
            // Everything there is: the member chooses on the consent page, where publishing is never chosen beforehand.
            TOOL_SCOPES,
            code,
          ),
        }
      : {},
  );
}
