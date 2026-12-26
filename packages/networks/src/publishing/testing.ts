import { randomUUID } from "node:crypto";
import { media as mediaTable, members, roles, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { eq } from "drizzle-orm";
import type { MediaRow } from "@studio/core/media/service";
import type { ObjectStore } from "@studio/core/media/storage";
import { PERMISSIONS } from "@studio/core/rbac/permissions";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { confirmPending, connectBluesky, handleCallback, startConnect } from "../accounts/connect";
import { createAccountsFixture, type AccountsFixture } from "../accounts/testing";
import type { NetworkId } from "../media-limits";
import type { PublishDeps } from "./types";

/** An object store that keeps files in memory. Signed links are plain addresses on a test host. */
export function memoryStore(): ObjectStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    async put(key, bytes) {
      files.set(key, bytes);
    },
    async get(key) {
      const f = files.get(key);
      if (!f) throw new Error(`no such object ${key}`);
      return f;
    },
    async remove(key) {
      files.delete(key);
    },
    async signedUrl(key) {
      return `https://media.example.com/signed/${encodeURIComponent(key)}?sig=test`;
    },
  };
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export type MediaOptions = Partial<{
  name: string;
  mimeType: string;
  width: number;
  height: number;
  appSlug: string | null;
  seconds: number;
}>;

export type PublishFixture = AccountsFixture & {
  publish: PublishDeps;
  store: ReturnType<typeof memoryStore>;
  ownerGuard: GuardSession;
  /** A scoped Social manager as a guard session. */
  guardFor: (memberId: string, email: string, scope: string[] | null) => GuardSession;
  /** A real member with a built-in role (writer, editor, social_manager, viewer), as a guard session carrying that role's permissions. */
  memberWithRole: (
    email: string,
    roleKey: string,
    scope?: string[] | null,
  ) => Promise<GuardSession & { memberId: string }>;
  connect: (network: NetworkId, apps?: string[]) => Promise<string>;
  addMedia: (options?: MediaOptions) => Promise<MediaRow>;
};

const TARGET: Record<string, string> = {
  x: "1000000001",
  linkedin: "urn:li:organization:5000001",
  threads: "400000000000001",
  youtube: "UCmockchannel0000000001",
  facebook: "200000000000001",
  instagram: "300000000000001",
  bluesky: "did:plc:mockuser000000000000001",
};

/** Accounts fixture plus the media side, so the composer and publisher run end to end against the mock networks. */
export async function createPublishFixture(): Promise<PublishFixture> {
  const base = await createAccountsFixture();
  const store = memoryStore();
  const publish: PublishDeps = {
    accounts: base.deps,
    media: { db: base.auth.db, store },
    sleep: async () => {},
  };
  const guardFor = (memberId: string, email: string, scope: string[] | null): GuardSession => ({
    member: { id: memberId, email, name: email.split("@")[0]!, appScope: scope },
    role: { id: "r", key: "social_manager", name: "Social manager", permissions: [...PERMISSIONS] },
  });
  return Object.assign(base, {
    publish,
    store,
    guardFor,
    ownerGuard: guardFor(base.auth.ownerId, "owner@example.com", null),
    async memberWithRole(email: string, roleKey: string, scope: string[] | null = null) {
      const [role] = await base.auth.db.select().from(roles).where(eq(roles.builtInKey, roleKey));
      const [row] = await base.auth.db
        .insert(members)
        .values({ email, name: email.split("@")[0]!, roleId: role!.id, appScope: scope })
        .returning({ id: members.id });
      return {
        memberId: row!.id,
        member: { id: row!.id, email, name: email.split("@")[0]!, appScope: scope },
        role: { id: role!.id, key: roleKey, name: role!.name, permissions: role!.permissions },
      };
    },
    async connect(network: NetworkId, apps = ["gridora"]) {
      if (network === "bluesky") {
        const pending = await connectBluesky(base.deps, base.ownerSession, {
          handle: "studio-mock.bsky.social",
          appPassword: "app-password-test-value",
        });
        if (!pending.ok) throw new Error(pending.message);
        const saved = await confirmPending(base.deps, base.actor, null, base.ownerSession, {
          id: pending.id,
          externalIds: [TARGET.bluesky!],
          apps,
          company: false,
        });
        if (!saved.ok) throw new Error(saved.message);
        return saved.accounts[0]!.id;
      }
      const start = await startConnect(base.deps, network, base.ownerSession);
      if (!start.ok) throw new Error(start.message);
      const result = await handleCallback(
        base.deps,
        network,
        await base.consent(start.url),
        base.ownerSession,
      );
      if (result.kind !== "pending") throw new Error(JSON.stringify(result));
      const done = await confirmPending(base.deps, base.actor, null, base.ownerSession, {
        id: result.id,
        externalIds: [TARGET[network]!],
        apps,
        company: false,
      });
      if (!done.ok) throw new Error(done.message);
      return done.accounts[0]!.id;
    },
    async addMedia(options: MediaOptions = {}) {
      const key = `test/${randomUUID()}`;
      await store.put(key, PNG_1X1, options.mimeType ?? "image/jpeg");
      const mimeType = options.mimeType ?? "image/jpeg";
      const [row] = await base.auth.db
        .insert(mediaTable)
        .values({
          appSlug: options.appSlug === undefined ? "gridora" : options.appSlug,
          storageKey: key,
          fileName: options.name ?? "photo.jpg",
          mimeType,
          sizeBytes: PNG_1X1.length,
          width: options.width ?? 1080,
          height: options.height ?? 1080,
          durationSeconds: mimeType.startsWith("video/") ? (options.seconds ?? 30) : null,
        })
        .returning();
      return row!;
    },
  });
}

/** One delivery row by id, for tests that do not import the query builder. */
export async function deliveryById(fx: PublishFixture, id: string) {
  const [row] = await fx.auth.db.select().from(socialDeliveries).where(eq(socialDeliveries.id, id));
  return row!;
}
/** The first delivery of a post. */
export async function firstDelivery(fx: PublishFixture, postId: string) {
  const [row] = await fx.auth.db
    .select()
    .from(socialDeliveries)
    .where(eq(socialDeliveries.socialPostId, postId));
  return row!;
}
export async function postById(fx: PublishFixture, id: string) {
  const [row] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, id));
  return row!;
}
