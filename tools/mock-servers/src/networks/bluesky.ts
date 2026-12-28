import { createHash } from "node:crypto";
import { type Ctx, HttpError, bearer, body, header, nextId, send } from "../http";
import { fail } from "../errors";
import { onReset, recordPosted } from "../state";
import { type TokenRecord, isLive, issueToken, lookupToken, revokeToken } from "../tokens";
import { defineRoutes } from "../routes";
import { counter, seeded } from "./common";

const S = "bluesky";
export const BLUESKY_ACCOUNT = {
  did: "did:plc:mockuser000000000000001",
  handle: "studio-mock.bsky.social",
  displayName: "Studio Mock",
};
const MAX_GRAPHEMES = 300;

interface StoredPost {
  uri: string;
  cid: string;
  record: Record<string, any>;
  indexedAt: string;
}
let posts: StoredPost[] = [];
let blobs = new Map<string, { mimeType: string; size: number }>();
const revs = counter(0n);
onReset(() => {
  posts = [];
  blobs = new Map();
  revs.reset();
});

const cid = (seed: string) => "bafyreimock" + createHash("sha256").update(seed).digest("hex").slice(0, 40);

function session(ctx: Ctx): TokenRecord {
  const token = bearer(ctx);
  if (!token) return fail(S, 401);
  const rec = lookupToken(S, token);
  if (!rec) throw new HttpError(400, { error: "InvalidToken", message: "Bad token scope" });
  if (!isLive(rec)) throw new HttpError(400, { error: "ExpiredToken", message: "Token has expired" });
  return rec;
}

function issue() {
  const access = issueToken(S, BLUESKY_ACCOUNT.did, { prefix: "eyJmockAccess.", ttlSeconds: 7200 });
  const refresh = issueToken(S, BLUESKY_ACCOUNT.did, {
    prefix: "eyJmockRefresh.",
    kind: "refresh",
    ttlSeconds: 90 * 86400,
  });
  return {
    accessJwt: access.token,
    refreshJwt: refresh.token,
    handle: BLUESKY_ACCOUNT.handle,
    did: BLUESKY_ACCOUNT.did,
    didDoc: { id: BLUESKY_ACCOUNT.did, alsoKnownAs: [`at://${BLUESKY_ACCOUNT.handle}`] },
    email: "studio@example.com",
    emailConfirmed: true,
    active: true,
  };
}

function graphemes(text: string): number {
  return [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)].length;
}

function postView(p: StoredPost) {
  return {
    uri: p.uri,
    cid: p.cid,
    author: {
      did: BLUESKY_ACCOUNT.did,
      handle: BLUESKY_ACCOUNT.handle,
      displayName: BLUESKY_ACCOUNT.displayName,
    },
    record: p.record,
    replyCount: seeded(p.uri + "r", 5),
    repostCount: seeded(p.uri + "p", 8),
    likeCount: seeded(p.uri + "l", 40),
    quoteCount: seeded(p.uri + "q", 3),
    indexedAt: p.indexedAt,
    labels: [],
  };
}

const isMe = (actor: string | null) => actor === BLUESKY_ACCOUNT.did || actor === BLUESKY_ACCOUNT.handle;

export const blueskyApi = defineRoutes(S, [
  [
    "POST",
    /^\/xrpc\/com\.atproto\.server\.createSession$/,
    (ctx) => {
      const b = body(ctx);
      if (!b.identifier || !b.password)
        return send(ctx, 400, {
          error: "InvalidRequest",
          message: 'Input must have the property "identifier" and "password"',
        });
      if (!isMe(b.identifier) || b.password === "wrong-password")
        return send(ctx, 401, { error: "AuthenticationRequired", message: "Invalid identifier or password" });
      send(ctx, 200, issue());
    },
  ],
  [
    "POST",
    /^\/xrpc\/com\.atproto\.server\.refreshSession$/,
    (ctx) => {
      const rec = lookupToken(S, bearer(ctx), "refresh");
      if (!rec) return send(ctx, 400, { error: "InvalidToken", message: "Token could not be verified" });
      if (!isLive(rec)) return send(ctx, 400, { error: "ExpiredToken", message: "Token has expired" });
      revokeToken(rec.token);
      send(ctx, 200, issue());
    },
  ],
  [
    "POST",
    /^\/xrpc\/com\.atproto\.server\.deleteSession$/,
    (ctx) => {
      const rec = lookupToken(S, bearer(ctx), "refresh");
      if (rec) revokeToken(rec.token);
      send(ctx, 200);
    },
  ],
  [
    "POST",
    /^\/xrpc\/com\.atproto\.repo\.uploadBlob$/,
    (ctx) => {
      session(ctx);
      const mimeType = header(ctx, "content-type") ?? "application/octet-stream";
      const link = cid(`blob${nextId()}${ctx.raw.length}`);
      blobs.set(link, { mimeType, size: ctx.raw.length });
      send(ctx, 200, { blob: { $type: "blob", ref: { $link: link }, mimeType, size: ctx.raw.length } });
    },
  ],
  [
    "POST",
    /^\/xrpc\/com\.atproto\.repo\.createRecord$/,
    (ctx) => {
      const rec = session(ctx);
      const b = body(ctx);
      if (b.repo !== rec.subject && b.repo !== BLUESKY_ACCOUNT.handle)
        return send(ctx, 400, { error: "InvalidRequest", message: "Invalid repo: must be your own account" });
      if (b.collection !== "app.bsky.feed.post")
        return send(ctx, 400, { error: "InvalidRequest", message: "Unsupported collection in the mock" });
      const record = b.record ?? {};
      if (record.$type !== "app.bsky.feed.post" || typeof record.text !== "string" || !record.createdAt) {
        return send(ctx, 400, {
          error: "InvalidRequest",
          message: "Record/text and Record/createdAt are required",
        });
      }
      if (graphemes(record.text) > MAX_GRAPHEMES)
        return send(ctx, 400, {
          error: "InvalidRequest",
          message: `Record/text must not be longer than ${MAX_GRAPHEMES} graphemes`,
        });
      const embed = record.embed;
      for (const img of embed?.images ?? []) {
        const blob = blobs.get(img.image?.ref?.$link);
        if (!blob)
          return send(ctx, 400, {
            error: "InvalidRequest",
            message: "Blob not found: upload it first with uploadBlob",
          });
        if (blob.size > 1_000_000)
          return send(ctx, 400, {
            error: "InvalidRequest",
            message: "Record/embed/images/0/image too big: the lexicon allows at most 1000000 bytes",
          });
      }
      if (embed?.$type === "app.bsky.embed.video") {
        const blob = blobs.get(embed.video?.ref?.$link);
        if (!blob)
          return send(ctx, 400, {
            error: "InvalidRequest",
            message: "Blob not found: upload it first with uploadBlob",
          });
        if (blob.mimeType !== "video/mp4" || blob.size > 100 * 1024 * 1024)
          return send(ctx, 400, {
            error: "InvalidRequest",
            message: "Record/embed/video must be video/mp4 up to 100 MB",
          });
      }
      if (embed?.$type === "app.bsky.embed.external") {
        const ext = embed.external ?? {};
        if (
          typeof ext.uri !== "string" ||
          typeof ext.title !== "string" ||
          typeof ext.description !== "string"
        )
          return send(ctx, 400, {
            error: "InvalidRequest",
            message: "Record/embed/external must have uri, title and description",
          });
        if (ext.thumb && !blobs.has(ext.thumb.ref?.$link))
          return send(ctx, 400, {
            error: "InvalidRequest",
            message: "Blob not found: upload it first with uploadBlob",
          });
      }
      const byteLength = Buffer.byteLength(record.text);
      for (const f of record.facets ?? []) {
        if (!(
          f.index.byteStart >= 0 &&
          f.index.byteEnd <= byteLength &&
          f.index.byteStart < f.index.byteEnd
        )) {
          return send(ctx, 400, { error: "InvalidRequest", message: "Facet byte range is outside the text" });
        }
      }
      const parent = record.reply?.parent;
      if (record.reply) {
        const root = record.reply.root;
        for (const ref of [root, parent])
          if (!posts.some((p) => p.uri === ref?.uri && p.cid === ref?.cid))
            return send(ctx, 400, {
              error: "InvalidRequest",
              message: "Record/reply must name the uri and cid of an existing post",
            });
      }
      const rkey = b.rkey ?? `${Date.now().toString(32)}${revs.next()}`.replace(/[^a-z0-9]/g, "");
      const uri = `at://${BLUESKY_ACCOUNT.did}/app.bsky.feed.post/${rkey}`;
      if (posts.some((p) => p.uri === uri))
        return send(ctx, 400, { error: "InvalidRequest", message: "Record already exists" });
      const stored: StoredPost = {
        uri,
        cid: cid(uri + record.text),
        record,
        indexedAt: new Date().toISOString(),
      };
      posts.push(stored);
      const images: string[] = record.embed?.video
        ? [record.embed.video.ref.$link]
        : (record.embed?.images ?? []).map((i: any) => i.image.ref.$link);
      recordPosted({
        id: uri,
        service: S,
        network: "bluesky",
        accountId: BLUESKY_ACCOUNT.did,
        text: record.text,
        mediaIds: images,
        url: `https://bsky.app/profile/${BLUESKY_ACCOUNT.handle}/post/${rkey}`,
        extra: {
          facets: record.facets ?? [],
          ...(parent ? { replyTo: parent.uri, root: record.reply.root.uri } : {}),
        },
      });
      send(ctx, 200, {
        uri,
        cid: stored.cid,
        commit: { cid: cid("commit" + uri), rev: revs.next().padStart(13, "2") },
        validationStatus: "valid",
      });
    },
  ],
  [
    "POST",
    /^\/xrpc\/com\.atproto\.repo\.deleteRecord$/,
    (ctx) => {
      session(ctx);
      const b = body(ctx);
      const uri = `at://${BLUESKY_ACCOUNT.did}/${b.collection}/${b.rkey}`;
      posts = posts.filter((p) => p.uri !== uri);
      send(ctx, 200, { commit: { cid: cid("delete" + uri), rev: revs.next().padStart(13, "2") } });
    },
  ],
  [
    "GET",
    /^\/xrpc\/com\.atproto\.repo\.getRecord$/,
    (ctx) => {
      session(ctx);
      const uri = `at://${BLUESKY_ACCOUNT.did}/${ctx.query.get("collection")}/${ctx.query.get("rkey")}`;
      if (!isMe(ctx.query.get("repo")))
        return send(ctx, 400, { error: "InvalidRequest", message: "Could not find repo" });
      const found = posts.find((p) => p.uri === uri);
      if (!found)
        return send(ctx, 400, { error: "RecordNotFound", message: `Could not locate record: ${uri}` });
      send(ctx, 200, { uri: found.uri, cid: found.cid, value: found.record });
    },
  ],
  [
    "GET",
    /^\/xrpc\/app\.bsky\.feed\.getAuthorFeed$/,
    (ctx) => {
      session(ctx);
      if (!isMe(ctx.query.get("actor")))
        return send(ctx, 400, { error: "InvalidRequest", message: "Profile not found" });
      const limit = Math.min(100, Number(ctx.query.get("limit") ?? 50));
      send(ctx, 200, {
        feed: [...posts]
          .reverse()
          .filter((p) => ctx.query.get("filter") !== "posts_no_replies" || !p.record.reply)
          .slice(0, limit)
          .map((p) => ({ post: postView(p) })),
      });
    },
  ],
  [
    "GET",
    /^\/xrpc\/app\.bsky\.feed\.getPosts$/,
    (ctx) => {
      session(ctx);
      const uris = ctx.query.getAll("uris");
      if (uris.length === 0 || uris.length > 25)
        return send(ctx, 400, { error: "InvalidRequest", message: "uris must have 1 to 25 items" });
      send(ctx, 200, { posts: posts.filter((p) => uris.includes(p.uri)).map(postView) });
    },
  ],
  [
    "GET",
    /^\/xrpc\/app\.bsky\.actor\.getProfile$/,
    (ctx) => {
      session(ctx);
      if (!isMe(ctx.query.get("actor")))
        return send(ctx, 400, { error: "InvalidRequest", message: "Profile not found" });
      send(ctx, 200, {
        ...BLUESKY_ACCOUNT,
        followersCount: 50 + posts.length,
        followsCount: 40,
        postsCount: posts.length,
        indexedAt: "2026-01-01T00:00:00.000Z",
      });
    },
  ],
]);
