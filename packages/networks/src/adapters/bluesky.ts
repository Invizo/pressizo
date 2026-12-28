/**
 * Bluesky adapter, AT Protocol over the account's PDS. Docs read 2026-12-21 (see docs/network-apis.md):
 * lexicons com.atproto.server.createSession, com.atproto.repo.uploadBlob, createRecord, getRecord,
 * app.bsky.feed.post, app.bsky.richtext.facet, app.bsky.embed.images / external / video,
 * app.bsky.feed.getPosts, getAuthorFeed, app.bsky.actor.getProfile.
 */
import { createHash } from "node:crypto";
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError, isNetworkError } from "./errors";
import { bearerHeader, createHttp } from "./http";
import { NETWORK_LIMITS } from "./limits";
import { blueskySignIn } from "../accounts/providers";
import type {
  AdapterDeps,
  AdapterTarget,
  Credentials,
  MetricSnapshot,
  NetworkAdapter,
  PostMedia,
  PublishInput,
  PublishResult,
  RemotePost,
  Target,
} from "./types";

type Facet = {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: string; uri?: string; tag?: string }>;
};

const TRAILING = /[.,;:!?)\]}'"]+$/;
const encoder = new TextEncoder();

/** Link and hashtag facets. Indexes are UTF-8 byte offsets, not characters. */
export function buildFacets(text: string): Facet[] {
  const facets: Facet[] = [];
  const byteOffset = (charIndex: number) => encoder.encode(text.slice(0, charIndex)).length;
  for (const m of text.matchAll(/https?:\/\/[^\s]+/g)) {
    const url = m[0].replace(TRAILING, "");
    if (!url) continue;
    const start = byteOffset(m.index);
    facets.push({
      index: { byteStart: start, byteEnd: start + encoder.encode(url).length },
      features: [{ $type: "app.bsky.richtext.facet#link", uri: url }],
    });
  }
  for (const m of text.matchAll(/(^|\s)#([^\s#.,;:!?'"()[\]{}]+)/g)) {
    const tag = m[2]!;
    if (/^\d+$/.test(tag) || [...tag].length > 64) continue;
    const start = byteOffset(m.index + m[1]!.length);
    facets.push({
      index: { byteStart: start, byteEnd: start + encoder.encode(`#${tag}`).length },
      features: [{ $type: "app.bsky.richtext.facet#tag", tag }],
    });
  }
  return facets.sort((a, b) => a.index.byteStart - b.index.byteStart);
}

const TID_ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";
/** A valid record key (13 character TID) taken from the delivery's attempt id, so a retry names the same record. */
export function rkeyFor(idempotencyKey: string): string {
  let n = createHash("sha256").update(idempotencyKey).digest().readBigUInt64BE(0) & 0x7fffffffffffffffn;
  let out = "";
  for (let i = 0; i < 13; i += 1) {
    out = TID_ALPHABET[Number(n & 31n)]! + out;
    n >>= 5n;
  }
  return out;
}

const parseUri = (uri: string) => /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/(.+)$/.exec(uri);
const webUrl = (handle: string | undefined, did: string, rkey: string) =>
  `https://bsky.app/profile/${handle ?? did}/post/${rkey}`;

export function createBlueskyAdapter(deps: AdapterDeps): NetworkAdapter & {
  /** Bluesky has no redirect sign-in: a handle and an app password make the session. */
  signIn(handle: string, appPassword: string): Promise<Target>;
} {
  const http = createHttp(deps, "Bluesky");
  const api = `${deps.settings.apiUrl}/xrpc`;
  const now = deps.now ?? (() => new Date());
  const auth = authMethods("bluesky", deps);

  async function uploadBlob(creds: Credentials, media: PostMedia) {
    const res = await http.call(
      `${api}/com.atproto.repo.uploadBlob`,
      {
        method: "POST",
        headers: { ...bearerHeader(creds.accessToken), "content-type": media.mimeType },
        bytes: await media.read(),
      },
      creds,
    );
    if (!res.body?.blob)
      throw new PermanentError("Bluesky did not return a blob reference", res.status, "rejected");
    return res.body.blob;
  }

  async function embedFor(creds: Credentials, post: PublishInput) {
    const images = post.media.filter((m) => m.kind === "image");
    const video = post.media.find((m) => m.kind === "video");
    if (video) {
      const blob = await uploadBlob(creds, video);
      return { $type: "app.bsky.embed.video", video: blob, ...(video.altText ? { alt: video.altText } : {}) };
    }
    if (images.length) {
      const out = [];
      for (const image of images)
        out.push({ alt: image.altText ?? "", image: await uploadBlob(creds, image) });
      return { $type: "app.bsky.embed.images", images: out };
    }
    if (post.link) {
      return {
        $type: "app.bsky.embed.external",
        external: {
          uri: post.link.url,
          title: post.link.title || post.link.url,
          description: post.link.description ?? "",
        },
      };
    }
    return undefined;
  }

  const view = (
    p: { uri: string; record?: { text?: string; createdAt?: string }; indexedAt?: string },
    did: string,
    handle?: string,
  ): RemotePost => {
    const parsed = parseUri(p.uri);
    return {
      remoteId: p.uri,
      url: parsed ? webUrl(handle, did, parsed[2]!) : null,
      text: String(p.record?.text ?? ""),
      createdAt: String(p.record?.createdAt ?? p.indexedAt ?? ""),
    };
  };

  /** Creates one record under a key made from the attempt id, so sending it again never makes a second one. */
  async function createPost(
    creds: Credentials,
    did: string,
    rkey: string,
    record: Record<string, unknown>,
  ): Promise<string> {
    try {
      const res = await http.call(
        `${api}/com.atproto.repo.createRecord`,
        {
          method: "POST",
          headers: bearerHeader(creds.accessToken),
          json: { repo: did, collection: "app.bsky.feed.post", rkey, record },
        },
        creds,
      );
      const uri = String(res.body?.uri ?? "");
      if (!uri)
        throw new PermanentError(
          "Bluesky accepted the post but did not return its address",
          res.status,
          "rejected",
        );
      return uri;
    } catch (error) {
      // The record key comes from the attempt id, so "already exists" means an earlier try of this same send worked.
      if (isNetworkError(error) && error.kind === "permanent" && /already exists/i.test(error.message)) {
        const uri = `at://${did}/app.bsky.feed.post/${rkey}`;
        const found = await http
          .call(
            `${api}/com.atproto.repo.getRecord?repo=${encodeURIComponent(did)}&collection=app.bsky.feed.post&rkey=${rkey}`,
            { headers: bearerHeader(creds.accessToken) },
            creds,
          )
          .catch(() => null);
        if (found?.body?.uri) return uri;
      }
      throw error;
    }
  }

  return {
    network: "bluesky",
    limits: NETWORK_LIMITS.bluesky,
    ...auth,
    authorizeUrl: () => null,

    async signIn(handle, appPassword) {
      try {
        return await blueskySignIn(
          { settings: deps.settings, redirectUri: "", fetch: deps.fetch ?? fetch, now },
          handle,
          appPassword,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "Bluesky sign-in failed";
        throw new PermanentError(message, (error as { status?: number }).status ?? 400, "rejected");
      }
    },

    async listTargets(creds): Promise<Target[]> {
      if (!creds.did) return [];
      const profile = await http
        .call(
          `${api}/app.bsky.actor.getProfile?actor=${encodeURIComponent(creds.did)}`,
          { headers: bearerHeader(creds.accessToken) },
          creds,
        )
        .catch(() => null);
      return [
        {
          externalId: creds.did,
          kind: "account",
          name: String(profile?.body?.displayName || creds.handle || creds.did),
          handle: creds.handle ? `@${creds.handle}` : null,
          pictureUrl: profile?.body?.avatar ?? null,
          scopes: ["app password"],
          credentials: creds,
        },
      ];
    },

    async publish(creds, target, post, idempotencyKey): Promise<PublishResult> {
      const did = creds.did ?? target.externalId;
      const text = withLink(post.text, post.link?.url);
      const embed = await embedFor(creds, post);
      const facets = buildFacets(text);
      const rkey = rkeyFor(idempotencyKey);
      const record = {
        $type: "app.bsky.feed.post",
        text,
        createdAt: now().toISOString(),
        ...(facets.length ? { facets } : {}),
        ...(embed ? { embed } : {}),
      };
      const uri = await createPost(creds, did, rkey, record);
      return { remoteId: uri, url: webUrl(creds.handle, did, rkey) };
    },

    commentRepeatable: true,
    async comment(creds, target, remoteId, text, idempotencyKey): Promise<string> {
      const did = creds.did ?? target.externalId;
      const [, , repo, collection, key] = remoteId.split("/");
      const post = await http.call(
        `${api}/com.atproto.repo.getRecord?${new URLSearchParams({
          repo: repo ?? "",
          collection: collection ?? "",
          rkey: key ?? "",
        })}`,
        { headers: bearerHeader(creds.accessToken) },
        creds,
      );
      const parent = { uri: remoteId, cid: String(post.body?.cid ?? "") };
      // Under a part of a thread, every answer names the thread's first post as its root.
      const root = post.body?.value?.reply?.root ?? parent;
      const facets = buildFacets(text);
      return createPost(creds, did, rkeyFor(idempotencyKey), {
        $type: "app.bsky.feed.post",
        text,
        createdAt: now().toISOString(),
        ...(facets.length ? { facets } : {}),
        reply: { root, parent },
      });
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      const did = creds.did ?? target.externalId;
      const res = await http.call(
        `${api}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(did)}&limit=50&filter=posts_no_replies`,
        { headers: bearerHeader(creds.accessToken) },
        creds,
      );
      return (res.body?.feed ?? [])
        .map((f: { post: Parameters<typeof view>[0] }) => view(f.post, did, creds.handle))
        .filter((p: RemotePost) => Date.parse(p.createdAt) >= since.getTime());
    },

    async metrics(creds, _target, remoteIds): Promise<MetricSnapshot[]> {
      const out: MetricSnapshot[] = [];
      for (let i = 0; i < remoteIds.length; i += 25) {
        const batch = remoteIds.slice(i, i + 25);
        const q = batch.map((u) => `uris=${encodeURIComponent(u)}`).join("&");
        const res = await http.call(
          `${api}/app.bsky.feed.getPosts?${q}`,
          { headers: bearerHeader(creds.accessToken) },
          creds,
        );
        for (const p of res.body?.posts ?? []) {
          out.push({
            remoteId: String(p.uri),
            metrics: {
              likeCount: Number(p.likeCount ?? 0),
              repostCount: Number(p.repostCount ?? 0),
              replyCount: Number(p.replyCount ?? 0),
              quoteCount: Number(p.quoteCount ?? 0),
            },
          });
        }
      }
      return out;
    },

    async remove(creds, target, remoteId) {
      const parsed = parseUri(remoteId);
      if (!parsed) throw new PermanentError(`${remoteId} is not a Bluesky post address`, 400, "rejected");
      await http.call(
        `${api}/com.atproto.repo.deleteRecord`,
        {
          method: "POST",
          headers: bearerHeader(creds.accessToken),
          json: { repo: creds.did ?? target.externalId, collection: "app.bsky.feed.post", rkey: parsed[2] },
        },
        creds,
      );
    },

    async followers(creds, target: AdapterTarget): Promise<number | null> {
      const actor = creds.did ?? target.externalId;
      const res = await http.call(
        `${api}/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`,
        { headers: bearerHeader(creds.accessToken) },
        creds,
      );
      return typeof res.body?.followersCount === "number" ? res.body.followersCount : null;
    },
  };
}
