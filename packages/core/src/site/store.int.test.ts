import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb, type Db } from "../db/client";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { REGISTRY_SITE, SINGLE_SITE } from "../testing/site";
import { getSiteProfile, storeSiteProfile } from "./store";

let temp: TempDatabase;
let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  temp = await createTempDatabase({ migrated: true, site: null });
  const handle = createDb(temp.url, 1);
  db = handle.db;
  close = () => handle.sql.end();
});
afterAll(async () => {
  await close?.();
  await temp?.drop();
});

it("has no site until one is stored, and keeps only the last one", async () => {
  expect(await getSiteProfile(db, "")).toBeNull();
  await storeSiteProfile(db, REGISTRY_SITE, null);
  await storeSiteProfile(db, SINGLE_SITE, null);
  expect(await getSiteProfile(db, "")).toEqual(SINGLE_SITE);
});

it("takes the address of the server's settings when there is one", async () => {
  await storeSiteProfile(db, SINGLE_SITE, null);
  const site = await getSiteProfile(db, "https://other.example.com/");
  expect(site).toEqual({ ...SINGLE_SITE, siteUrl: "https://other.example.com" });
});
