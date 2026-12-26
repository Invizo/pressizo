/**
 * Test helper, run as its own process by social-publish.int.test.ts. It sends one delivery and kills itself
 * (SIGKILL, no cleanup code runs) right after the mock network has accepted the post, which is the worst moment
 * for a worker to die: the post exists but the Studio never recorded it.
 */
import { createDb } from "@studio/core/db/client";
import { createSecretBox } from "@studio/core/crypto/secrets";
import { deliverOne } from "@studio/networks/publishing/deliver";

const env = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};

const mock = env("KILL_MOCK_URL");
const marker = env("KILL_AFTER_PATH");

// Only the local mock may be called, whatever the settings say.
const guardedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(mock)) throw new Error(`refusing to call ${url}`);
  const response = await fetch(input, init);
  if ((init?.method ?? "GET") === "POST" && url.includes(marker) && response.ok)
    process.kill(process.pid, "SIGKILL");
  return response;
};

const { db } = createDb(env("KILL_DATABASE_URL"), 2);
const box = createSecretBox({ current: 1, keys: { 1: Buffer.from(env("KILL_KEY_HEX"), "hex") } });
await deliverOne(
  {
    accounts: {
      db,
      box,
      settings: JSON.parse(env("KILL_SETTINGS")),
      appUrl: "https://studio.example.com",
      mailer: { send: async () => {} },
      fetch: guardedFetch,
    },
    media: { db, store: { get: async () => Buffer.alloc(0) } as never },
    sleep: async () => {},
  },
  env("KILL_DELIVERY_ID"),
);
console.log("finished without being killed");
process.exit(3);
