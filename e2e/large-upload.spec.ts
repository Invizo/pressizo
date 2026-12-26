import { expect, test } from "@playwright/test";
import { tinyMp4 } from "../packages/core/src/media/testing";
import { csrfTokensOf, withDb } from "./db";

/** Next keeps only 10 MB of a body for a route behind proxy.ts, so the two upload addresses stay out of it. */

const NAMES = ["large-page.mp4", "large-api.mp4"];
const clean = () =>
  withDb(async (sql) => {
    await sql`delete from media where file_name in ${sql(NAMES)}`;
    await sql`delete from settings where key = 'tools.access'`;
  });
test.beforeAll(clean);
test.afterAll(clean);

test("a video of 11 MB arrives whole, from the Files page's address and over the API", async ({
  request,
  playwright,
  baseURL,
}) => {
  // The rest of the file is an unused box, which the format allows.
  const rest = Buffer.alloc(11 * 1024 * 1024);
  rest.writeUInt32BE(rest.length);
  rest.write("free", 4);
  const video = Buffer.concat([tinyMp4({ width: 640, height: 360, seconds: 2 }), rest]);
  const file = (name: string) => ({
    "content-type": "application/octet-stream",
    "x-app": "company",
    "x-file-name": name,
  });

  await withDb(
    (sql) =>
      sql`insert into settings (key, value)
          values ('tools.access', ${sql.json({ access: "everyone", readOnly: false, publishing: false })})
          on conflict (key) do update set value = excluded.value`,
  );
  // Other tests sign the Owner in as well; only the code of this test's own session is accepted.
  let member = {};
  let token: string | undefined;
  for (const code of await csrfTokensOf("owner@example.com")) {
    member = { origin: baseURL!, "x-csrf-token": code };
    const made = await request.post("/api/tools/tokens", {
      headers: member,
      data: { name: "Large upload", scopes: ["read", "write"], days: 1, apps: null },
    });
    if (!made.ok()) continue;
    token = ((await made.json()) as { token: string }).token;
    break;
  }

  const page = await request.post("/api/media", {
    headers: { ...member, ...file(NAMES[0]!) },
    data: video,
  });
  expect(page.status(), await page.text()).toBe(201);
  const tool = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const api = await tool.post("/api/v1/media", {
    headers: { authorization: `Bearer ${token}`, ...file(NAMES[1]!) },
    data: video,
  });
  expect(api.status(), await api.text()).toBe(200);
  await tool.dispose();

  const stored = await withDb((sql) => sql`select size_bytes from media where file_name in ${sql(NAMES)}`);
  expect(stored.map((f) => f.size_bytes)).toEqual([video.length, video.length]);
});
