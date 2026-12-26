/**
 * Starts the web logger, which also logs every error a request leaves unhandled, with the request's ID (see
 * packages/core/src/logging). Then reads the settings, so a wrong one stops the server here and not on the first request.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { initLogger } = await import("@studio/core/logging/logger");
  initLogger({ service: "web" });
  const { checkSettings } = await import("./lib/start-check");
  checkSettings();
}

export async function onRequestError(
  error: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routeType: string; routePath: string },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logger } = await import("@studio/core/logging/logger");
  const header = request.headers["x-request-id"];
  const requestId = typeof header === "string" ? header : undefined;
  logger().error(
    {
      event: "request.error",
      requestId,
      method: request.method,
      path: request.path.split("?")[0],
      route: context.routePath,
      type: context.routeType,
      err: error,
    },
    "request failed",
  );
}
