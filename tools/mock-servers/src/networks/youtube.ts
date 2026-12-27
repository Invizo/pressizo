import { type Ctx, bearer, body, header, send } from "../http";
import { fail } from "../errors";
import { onReset, recordPosted } from "../state";
import { type TokenRecord, isLive, issueToken, lookupToken, revokeToken, takeCode } from "../tokens";
import { defineRoutes } from "../routes";
import { consentRedirect, counter, seeded } from "./common";

const S = "youtube";
export const YOUTUBE_CHANNEL = {
  id: "UCmockchannel0000000001",
  title: "Studio Mock Channel",
  uploads: "UUmockchannel0000000001",
};

interface Video {
  id: string;
  snippet: Record<string, any>;
  status: Record<string, any>;
  publishedAt: string;
  thumbnail?: boolean;
}
interface Upload {
  id: string;
  total: number;
  received: number;
  resource: Record<string, any>;
}

let videos: Video[] = [];
let uploads = new Map<string, Upload>();
const ids = counter(0n);
onReset(() => {
  videos = [];
  uploads = new Map();
  ids.reset();
});

function user(ctx: Ctx): TokenRecord {
  const rec = lookupToken(S, bearer(ctx));
  if (!isLive(rec)) return fail(S, 401);
  return rec;
}

const videoId = (n: string) => `mockVid${n.padStart(5, "0")}`;
const stats = (id: string) => ({
  viewCount: String(seeded(id + "v", 3000)),
  likeCount: String(seeded(id + "l", 200)),
  commentCount: String(seeded(id + "c", 30)),
  favoriteCount: "0",
});

function resource(v: Video) {
  return {
    kind: "youtube#video",
    etag: `mock-${v.id}`,
    id: v.id,
    snippet: {
      publishedAt: v.publishedAt,
      channelId: YOUTUBE_CHANNEL.id,
      channelTitle: YOUTUBE_CHANNEL.title,
      ...v.snippet,
    },
    status: v.status,
  };
}

/** Token and revoke endpoints sit on the google service; the data API on youtube. */
export const googleApi = defineRoutes(S, [
  [
    "POST",
    /^\/token$/,
    (ctx) => {
      const b = body(ctx);
      if (b.grant_type === "authorization_code") {
        const data = takeCode(S, b.code);
        if (!data || data.redirect_uri !== b.redirect_uri)
          return send(ctx, 400, { error: "invalid_grant", error_description: "Bad Request" });
        const access = issueToken(S, YOUTUBE_CHANNEL.id, {
          prefix: "mock_yt_at_",
          ttlSeconds: 3599,
          scope: data.scope,
        });
        const out: Record<string, unknown> = {
          access_token: access.token,
          expires_in: 3599,
          scope: data.scope,
          token_type: "Bearer",
        };
        if (data.offline)
          out.refresh_token = issueToken(S, YOUTUBE_CHANNEL.id, {
            prefix: "mock_yt_rt_",
            kind: "refresh",
            ttlSeconds: null,
            scope: data.scope,
          }).token;
        return send(ctx, 200, out);
      }
      if (b.grant_type === "refresh_token") {
        const rt = lookupToken(S, b.refresh_token, "refresh");
        if (!isLive(rt))
          return send(ctx, 400, {
            error: "invalid_grant",
            error_description: "Token has been expired or revoked.",
          });
        const access = issueToken(S, rt.subject, {
          prefix: "mock_yt_at_",
          ttlSeconds: 3599,
          scope: rt.scope,
        });
        return send(ctx, 200, {
          access_token: access.token,
          expires_in: 3599,
          scope: rt.scope,
          token_type: "Bearer",
        });
      }
      send(ctx, 400, { error: "unsupported_grant_type", error_description: "Invalid grant_type" });
    },
  ],
  [
    "POST",
    /^\/revoke$/,
    (ctx) => {
      revokeToken(String(body(ctx).token ?? ""));
      send(ctx, 200, {});
    },
  ],
]);

export const googleAuth = defineRoutes(S, [
  [
    "GET",
    /^\/o\/oauth2\/v2\/auth$/,
    (ctx) => {
      consentRedirect(ctx, {
        service: S,
        required: ["client_id", "redirect_uri", "response_type", "scope"],
        denied: { error: "access_denied", description: "The user denied the request" },
        extra: (q) => ({ offline: q.get("access_type") === "offline" }),
      });
    },
  ],
]);

export const youtubeApi = defineRoutes(S, [
  [
    "GET",
    /^\/youtube\/v3\/channels$/,
    (ctx) => {
      user(ctx);
      if (ctx.query.get("mine") !== "true") return fail(S, 400, { message: "Mock supports mine=true only" });
      send(ctx, 200, {
        kind: "youtube#channelListResponse",
        etag: "mock",
        pageInfo: { totalResults: 1, resultsPerPage: 5 },
        items: [
          {
            kind: "youtube#channel",
            etag: "mock",
            id: YOUTUBE_CHANNEL.id,
            snippet: {
              title: YOUTUBE_CHANNEL.title,
              description: "",
              customUrl: "@studiomock",
              publishedAt: "2025-01-01T00:00:00Z",
            },
            contentDetails: { relatedPlaylists: { uploads: YOUTUBE_CHANNEL.uploads } },
            statistics: {
              viewCount: String(1000 + videos.length),
              subscriberCount: String(250),
              hiddenSubscriberCount: false,
              videoCount: String(videos.length),
            },
          },
        ],
      });
    },
  ],
  [
    "GET",
    /^\/youtube\/v3\/playlistItems$/,
    (ctx) => {
      user(ctx);
      if (ctx.query.get("playlistId") !== YOUTUBE_CHANNEL.uploads)
        return fail(S, 404, {
          message: "The playlist identified with the request's playlistId parameter cannot be found.",
        });
      const max = Math.min(50, Number(ctx.query.get("maxResults") ?? 5));
      const rows = [...videos].reverse().slice(0, max);
      send(ctx, 200, {
        kind: "youtube#playlistItemListResponse",
        etag: "mock",
        pageInfo: { totalResults: videos.length, resultsPerPage: max },
        items: rows.map((v) => ({
          kind: "youtube#playlistItem",
          etag: `mock-${v.id}`,
          id: `PL${v.id}`,
          snippet: {
            publishedAt: v.publishedAt,
            channelId: YOUTUBE_CHANNEL.id,
            title: v.snippet.title,
            description: v.snippet.description ?? "",
            playlistId: YOUTUBE_CHANNEL.uploads,
            resourceId: { kind: "youtube#video", videoId: v.id },
          },
          contentDetails: { videoId: v.id, videoPublishedAt: v.publishedAt },
        })),
      });
    },
  ],
  [
    "GET",
    /^\/youtube\/v3\/videos$/,
    (ctx) => {
      user(ctx);
      const wanted = (ctx.query.get("id") ?? "").split(",").filter(Boolean);
      const part = ctx.query.get("part") ?? "snippet";
      send(ctx, 200, {
        kind: "youtube#videoListResponse",
        etag: "mock",
        pageInfo: { totalResults: wanted.length, resultsPerPage: wanted.length },
        items: videos
          .filter((v) => wanted.includes(v.id))
          .map((v) => ({
            ...(part.includes("snippet") ? resource(v) : { kind: "youtube#video", id: v.id }),
            ...(part.includes("statistics") ? { statistics: stats(v.id) } : {}),
          })),
      });
    },
  ],
  [
    "POST",
    /^\/youtube\/v3\/commentThreads$/,
    (ctx) => {
      user(ctx);
      const snippet = body(ctx).snippet ?? {};
      const text = snippet.topLevelComment?.snippet?.textOriginal;
      if (!videos.some((v) => v.id === snippet.videoId))
        return fail(S, 404, { message: "The video identified by the videoId parameter could not be found." });
      if (typeof text !== "string" || !text || text.length > 10_000)
        return fail(S, 400, { message: "The comment text must have between 1 and 10,000 characters." });
      const id = `mockComment${ids.next()}`;
      recordPosted({
        id,
        service: S,
        network: "youtube",
        accountId: YOUTUBE_CHANNEL.id,
        text,
        mediaIds: [],
        url: `https://www.youtube.com/watch?v=${snippet.videoId}&lc=${id}`,
        extra: { replyTo: snippet.videoId },
      });
      send(ctx, 200, { kind: "youtube#commentThread", etag: "mock", id });
    },
  ],
  [
    "DELETE",
    /^\/youtube\/v3\/videos$/,
    (ctx) => {
      user(ctx);
      const at = videos.findIndex((v) => v.id === ctx.query.get("id"));
      if (at === -1)
        return fail(S, 404, { message: "The video that you are trying to delete cannot be found." });
      videos.splice(at, 1);
      send(ctx, 204);
    },
  ],
  [
    "POST",
    /^\/upload\/youtube\/v3\/videos$/,
    (ctx) => {
      user(ctx);
      if (ctx.query.get("uploadType") !== "resumable")
        return fail(S, 400, { message: "Mock supports uploadType=resumable only" });
      const b = body(ctx);
      const total = Number(header(ctx, "x-upload-content-length"));
      if (!b.snippet?.title)
        return fail(S, 400, { message: "The request metadata specifies an invalid or empty video title." });
      if (!Number.isFinite(total) || total <= 0)
        return fail(S, 400, { message: "X-Upload-Content-Length is required" });
      const id = `up${ids.next()}`;
      uploads.set(id, { id, total, received: 0, resource: b });
      send(ctx, 200, undefined, {
        location: `${ctx.origin}/youtube/upload/session/${id}?uploadType=resumable`,
      });
    },
  ],
  [
    "PUT",
    /^\/upload\/session\/(\w+)$/,
    (ctx, m) => {
      const up = uploads.get(m[1]!);
      if (!up) return fail(S, 404, { message: "Upload session not found or expired" });
      const range = header(ctx, "content-range") ?? "";
      const probe = range.match(/^bytes \*\/(\d+)$/);
      const chunk = range.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      if (!probe && !chunk && !(up.total === ctx.raw.length))
        return fail(S, 400, { message: "Content-Range header is required for chunked uploads" });
      if (chunk) {
        if (Number(chunk[1]) !== up.received)
          return send(ctx, 308, undefined, up.received ? { range: `bytes=0-${up.received - 1}` } : {});
        up.received = Number(chunk[2]) + 1;
      } else if (!probe) up.received = ctx.raw.length;
      if (up.received < up.total)
        return send(ctx, 308, undefined, up.received ? { range: `bytes=0-${up.received - 1}` } : {});
      uploads.delete(up.id);
      const n = ids.next();
      const id = videoId(n);
      const video: Video = {
        id,
        snippet: {
          title: up.resource.snippet.title,
          description: up.resource.snippet.description ?? "",
          tags: up.resource.snippet.tags ?? [],
          categoryId: up.resource.snippet.categoryId ?? "22",
        },
        status: {
          uploadStatus: "uploaded",
          privacyStatus: up.resource.status?.privacyStatus ?? "public",
          license: "youtube",
          embeddable: true,
          publicStatsViewable: true,
          madeForKids: up.resource.status?.selfDeclaredMadeForKids ?? false,
          selfDeclaredMadeForKids: up.resource.status?.selfDeclaredMadeForKids ?? false,
        },
        publishedAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
      };
      videos.push(video);
      recordPosted({
        id,
        service: S,
        network: "youtube",
        accountId: YOUTUBE_CHANNEL.id,
        text: video.snippet.title,
        mediaIds: [],
        url: `https://www.youtube.com/watch?v=${id}`,
        extra: {
          description: video.snippet.description,
          privacyStatus: video.status.privacyStatus,
          bytes: up.total,
        },
      });
      send(ctx, 201, resource(video));
    },
  ],
  [
    "POST",
    /^\/upload\/youtube\/v3\/thumbnails\/set$/,
    (ctx) => {
      user(ctx);
      const v = videos.find((x) => x.id === ctx.query.get("videoId"));
      if (!v)
        return fail(S, 404, { message: "The video identified by the videoId parameter could not be found." });
      v.thumbnail = true;
      const t = (w: number, h: number) => ({
        url: `https://i.ytimg.com/vi/${v.id}/mock.jpg`,
        width: w,
        height: h,
      });
      send(ctx, 200, {
        kind: "youtube#thumbnailSetResponse",
        etag: "mock",
        items: [{ default: t(120, 90), medium: t(320, 180), high: t(480, 360) }],
      });
    },
  ],
]);
