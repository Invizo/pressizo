import { createServer } from "node:http";
import { startMockServer } from "./app";

/** Helpers for tests in this and other packages. */
export { startMockServer };

/** An app JWT shaped like GitHub's (RS256, iss/iat/exp). The mock checks claims, not the signature. */
export function fakeAppJwt(appId = "12345", nowSeconds = Math.floor(Date.now() / 1000)): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId })}.${Buffer.from("mock-signature").toString("base64url")}`;
}

export interface Received {
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A throwaway HTTP receiver, for webhook deliveries. */
export async function startReceiver(status = 200) {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(status);
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
