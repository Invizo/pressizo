import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { apps, media, posts } from "../db/schema";
import { blogFileName } from "../media/names";
import { imageUrl } from "../site/profile";
import { storeStorage } from "../site/storage";
import { getSiteProfile } from "../site/store";
import { createAuthFixture, TEST_APP_URL, TEST_SECRET, type AuthFixture } from "../testing/auth-fixture";
import type { ToolActor } from "../tools/tokens";
import { newWebsiteState, type WebsiteDeps } from "./guard";
import { createWebsiteKey } from "./keys";

export type WebsiteFixture = {
  auth: AuthFixture;
  owner: ToolActor;
  deps: WebsiteDeps;
  files: Map<string, Buffer>;
  makeKey: (
    app?: string,
    more?: { perMinute?: number; days?: number | null; name?: string },
  ) => Promise<{ id: string; key: string }>;
  addPost: (values: Partial<typeof posts.$inferInsert> & { slug: string }) => Promise<string>;
  changePost: (id: string, values: Partial<typeof posts.$inferInsert>) => Promise<void>;
  /** A file of the library and the address posts use for it. */
  addPicture: (
    values?: Partial<typeof media.$inferInsert>,
  ) => Promise<{ id: string; file: string; src: string }>;
};

/** A Studio that keeps its posts itself, with the apps "shop" and "notes". */
export async function createWebsiteFixture(): Promise<WebsiteFixture> {
  const auth = await createAuthFixture();
  const { db } = auth;
  await db.insert(apps).values([
    { slug: "shop", name: "Shop" },
    { slug: "notes", name: "Notes" },
  ]);
  await storeStorage(db, "studio", auth.ownerId);
  const owner = { memberId: auth.ownerId, email: "owner@example.com", name: "Olga Owner", ip: null };
  const files = new Map<string, Buffer>();
  const now = () => auth.clock.now;
  return {
    auth,
    owner,
    files,
    deps: {
      db,
      store: {
        async get(key) {
          const found = files.get(key);
          if (!found) throw new Error("no such object");
          return found;
        },
      },
      secret: TEST_SECRET,
      appUrl: TEST_APP_URL,
      trustProxy: true,
      state: newWebsiteState(),
      now,
    },
    async makeKey(
      app = "shop",
      {
        perMinute = 120,
        days = 90,
        name = "Website",
      }: { perMinute?: number; days?: number | null; name?: string } = {},
    ) {
      const made = await createWebsiteKey({ db, secret: TEST_SECRET, appUrl: TEST_APP_URL, now }, owner, {
        name,
        app,
        perMinute,
        days,
      });
      if (!made.ok) throw new Error(made.message);
      return made;
    },
    async addPost(values) {
      const [row] = await db
        .insert(posts)
        .values({ appSlug: "shop", title: values.slug, date: "2027-01-01", status: "visible", ...values })
        .returning({ id: posts.id });
      return row!.id;
    },
    async changePost(id, values) {
      await db.update(posts).set(values).where(eq(posts.id, id));
    },
    async addPicture(values = {}) {
      const bytes = Buffer.from("picture bytes");
      const row = {
        id: randomUUID(),
        appSlug: "shop",
        fileName: "Two shelves.webp",
        mimeType: "image/webp",
        storageKey: `media/${randomUUID()}`,
        sizeBytes: bytes.length,
        width: 800,
        height: 450,
        ...values,
      };
      await db.insert(media).values(row);
      files.set(row.storageKey, bytes);
      const file = blogFileName(row);
      const site = await getSiteProfile(db);
      return { id: row.id, file, src: imageUrl(site!, row.appSlug ?? "shop", file) };
    },
  };
}

export const ask = (path: string, key?: string | null, init: RequestInit & { ip?: string } = {}): Request => {
  const headers = new Headers(init.headers);
  if (key) headers.set("authorization", `Bearer ${key}`);
  headers.set("x-forwarded-for", init.ip ?? "203.0.113.9");
  return new Request(`${TEST_APP_URL}/api/content/v1/${path}`, { ...init, headers });
};
