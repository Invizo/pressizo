import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { anthropicApi } from "./ai/anthropic";
import { commandcodeApi, deepseekApi, openrouterApi, zaiApi } from "./ai/chat";
import { controlHandler } from "./control";
import { githubHandler, githubWebHandler } from "./github/github";
import { blueskyApi } from "./networks/bluesky";
import { linkedinApi, linkedinAuth } from "./networks/linkedin";
import { metaApi, metaAuth } from "./networks/meta";
import { threadsApi, threadsAuth } from "./networks/threads";
import { xApi, xAuth } from "./networks/x";
import { openaiApi } from "./openai/openai";
import { googleApi, googleAuth, youtubeApi } from "./networks/youtube";
import { registerService, routeRequest } from "./router";
import { sendJson } from "./http";

let registered = false;
function registerAll(): void {
  if (registered) return;
  registered = true;
  registerService("control", controlHandler);
  registerService("github", githubHandler);
  registerService("github-web", githubWebHandler, "github");
  registerService("openai", openaiApi);
  registerService("anthropic", anthropicApi);
  registerService("deepseek", deepseekApi);
  registerService("zai", zaiApi);
  registerService("commandcode", commandcodeApi);
  registerService("openrouter", openrouterApi);
  registerService("x", xApi);
  registerService("x-auth", xAuth, "x");
  registerService("linkedin", linkedinApi);
  registerService(
    "linkedin-auth",
    async (ctx) => (await linkedinAuth(ctx)) || (await linkedinApi(ctx)),
    "linkedin",
  );
  registerService("bluesky", blueskyApi);
  registerService("meta", metaApi);
  registerService("meta-auth", metaAuth, "meta");
  registerService("threads", threadsApi);
  registerService("threads-auth", threadsAuth, "threads");
  registerService("youtube", youtubeApi);
  registerService("google", googleApi, "youtube");
  registerService("google-auth", googleAuth, "youtube");
}

export interface RunningMock {
  url: string;
  port: number;
  server: Server;
  close: () => Promise<void>;
}

export function createMockServer(): Server {
  registerAll();
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    routeRequest(req, res).catch((error: unknown) => {
      sendJson(res, 500, { error: String(error) });
    });
  });
}

/** Starts the mock on a port (0 picks a free one). Used by tests and by server.ts. */
export async function startMockServer(opts: { port?: number; host?: string } = {}): Promise<RunningMock> {
  const server = createMockServer();
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
