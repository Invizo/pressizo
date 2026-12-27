import { type Ctx, bearer, params, send } from "../http";
import { fail } from "../errors";
import { onReset, recordPosted } from "../state";
import { type TokenRecord, isLive, issueToken, lookupToken, takeCode } from "../tokens";
import { defineRoutes, type RouteTable } from "../routes";
import { consentRedirect, counter, seeded } from "./common";

const S = "meta";
export const META_USER = { id: "100000000000001", name: "Studio Mock" };
export const META_PAGE = { id: "200000000000001", name: "Mock Page" };
export const META_IG = { id: "300000000000001", username: "mock_ig" };

interface FbPost {
  id: string;
  message: string;
  created_time: string;
  mediaIds: string[];
  link?: string;
}
interface IgMedia {
  id: string;
  caption: string;
  timestamp: string;
  permalink: string;
  media_type: string;
  media_url: string;
}
interface Container {
  id: string;
  ig: string;
  image_url?: string;
  video_url?: string;
  caption: string;
  media_type: string;
  published: boolean;
  carouselItem: boolean;
  children: string[];
  alt?: string;
  /** Status polls answered so far; videos stay IN_PROGRESS for the first two. */
  polls: number;
}

/** Containers whose media address contains this text end in ERROR, to test a rejected file. */
export const IG_FAIL_MARKER = "mock-fail";

let fbPosts: FbPost[] = [];
let igMedia: IgMedia[] = [];
/** A video post answers with the id of the video, not of the post. */
let fbVideos = new Map<string, string>();
let containers = new Map<string, Container>();
let photos = new Map<string, { page: string; alt?: string; source: string }>();
const ids = counter(500000000000000n);
/** Pages the person manages beside the usual one. */
let morePages: string[] = [];
export const addPages = (names: string[]) => {
  morePages = names;
};
onReset(() => {
  morePages = [];
  fbPosts = [];
  igMedia = [];
  fbVideos = new Map();
  containers = new Map();
  photos = new Map();
  ids.reset();
});

/** Graph paths may carry a version segment such as /v27.0; it is ignored. */
const unversion = (ctx: Ctx) => {
  ctx.path = ctx.path.replace(/^\/v\d+\.\d+(?=\/|$)/, "") || "/";
};

function accessToken(ctx: Ctx): TokenRecord {
  const raw = (params(ctx).access_token as string | undefined) ?? bearer(ctx);
  const rec = lookupToken(S, raw);
  if (!isLive(rec)) return fail(S, 401);
  return rec;
}

/** Posting to a Page needs that Page's own token. */
function pageToken(ctx: Ctx, page: string): TokenRecord {
  const rec = accessToken(ctx);
  if (rec.meta.kind !== "page" || rec.subject !== page) fail(S, 403);
  return rec;
}

const urlOf = (id: string) => `https://www.facebook.com/${id}`;
const iso = () => new Date().toISOString().replace(/\.\d+Z$/, "+0000");

function notFound(id: string): never {
  return fail(S, 400, {
    message: `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`,
  });
}

function containerStatus(c: Container): string {
  if (c.published) return "PUBLISHED";
  const address = `${c.image_url ?? ""}${c.video_url ?? ""}`;
  if (address.includes(IG_FAIL_MARKER)) return "ERROR";
  if (c.children.some((k) => containerStatus(containers.get(k)!) !== "FINISHED")) return "IN_PROGRESS";
  if ((c.video_url || c.media_type === "REELS") && c.polls < 3) return "IN_PROGRESS";
  return "FINISHED";
}

function insightsFor(ctx: Ctx, id: string, period: string) {
  const metrics = (ctx.query.get("metric") ?? "").split(",").filter(Boolean);
  if (metrics.length === 0) fail(S, 400, { message: "(#100) The metric parameter is required" });
  return {
    data: metrics.map((name) => ({
      name,
      period,
      values: [
        {
          value: seeded(id + name, 900),
          ...(period === "day" ? { end_time: new Date().toISOString().replace(/\.\d+Z$/, "+0000") } : {}),
        },
      ],
      title: name,
      description: `Mock value for ${name}`,
      id: `${id}/insights/${name}/${period}`,
    })),
  };
}

function listFeed(ctx: Ctx) {
  const limit = Math.min(100, Number(ctx.query.get("limit") ?? 25));
  const since = Number(ctx.query.get("since") ?? 0);
  const rows = [...fbPosts]
    .reverse()
    .filter((p) => !since || Date.parse(p.created_time) >= since * 1000)
    .slice(0, limit);
  return {
    data: rows.map((p) => ({
      id: p.id,
      message: p.message,
      created_time: p.created_time,
      permalink_url: urlOf(p.id),
    })),
    paging: { cursors: { before: rows[0]?.id ?? "", after: rows[rows.length - 1]?.id ?? "" } },
  };
}

function createFbPost(page: string, message: string, mediaIds: string[], link?: string): FbPost {
  const post: FbPost = { id: `${page}_${ids.next()}`, message, created_time: iso(), mediaIds, link };
  fbPosts.push(post);
  recordPosted({
    id: post.id,
    service: S,
    network: "facebook",
    accountId: page,
    text: message,
    mediaIds,
    url: urlOf(post.id),
    extra: link ? { link } : {},
  });
  return post;
}

const table: RouteTable = [
  [
    "GET",
    /^\/oauth\/access_token$/,
    (ctx) => {
      const p = params(ctx);
      if (p.grant_type === "fb_exchange_token") {
        const rec = lookupToken(S, p.fb_exchange_token);
        if (!isLive(rec))
          return fail(S, 400, { message: "Error validating access token: Session has expired" });
        const t = issueToken(S, rec.subject, {
          prefix: "mock_fb_ll_",
          ttlSeconds: 60 * 86400,
          meta: { kind: "user" },
        });
        return send(ctx, 200, { access_token: t.token, token_type: "bearer", expires_in: 60 * 86400 });
      }
      const data = takeCode(S, p.code);
      if (!data || data.redirect_uri !== p.redirect_uri)
        return send(ctx, 400, {
          error: {
            message: "This authorization code has been used or has expired.",
            type: "OAuthException",
            code: 100,
            error_subcode: 36007,
            fbtrace_id: "A0mockTrace0000000",
          },
        });
      const t = issueToken(S, META_USER.id, {
        prefix: "mock_fb_st_",
        ttlSeconds: 3600,
        meta: { kind: "user" },
        scope: data.scope,
      });
      send(ctx, 200, { access_token: t.token, token_type: "bearer", expires_in: 3600 });
    },
  ],
  [
    "GET",
    /^\/me$/,
    (ctx) => {
      const rec = accessToken(ctx);
      send(ctx, 200, rec.meta.kind === "page" ? META_PAGE : META_USER);
    },
  ],
  [
    "GET",
    /^\/(\d+)\/accounts$/,
    (ctx, m) => {
      const rec = accessToken(ctx);
      if (m[1] !== rec.subject && m[1] !== "me") return notFound(m[1]!);
      meAccounts(ctx, rec);
    },
  ],
  ["GET", /^\/me\/accounts$/, (ctx) => meAccounts(ctx, accessToken(ctx))],
  [
    "POST",
    /^\/(\d+)\/feed$/,
    (ctx, m) => {
      pageToken(ctx, m[1]!);
      const p = params(ctx);
      const attached: string[] = Array.isArray(p.attached_media)
        ? p.attached_media.map((a: { media_fbid?: string } | string) =>
            String(
              typeof a === "string" ? (JSON.parse(a) as { media_fbid?: string }).media_fbid : a.media_fbid,
            ),
          )
        : Object.entries(p)
            .filter(([k]) => /^attached_media\[\d+\]$/.test(k))
            .map(([, v]) => String((JSON.parse(String(v)) as { media_fbid?: string }).media_fbid));
      for (const id of attached)
        if (!photos.has(id))
          return fail(S, 400, { message: `(#100) Invalid attached_media: photo ${id} was not uploaded` });
      if (!p.message && !p.link && attached.length === 0)
        return fail(S, 400, { message: "(#100) The parameter message is required" });
      send(ctx, 200, { id: createFbPost(m[1]!, String(p.message ?? ""), attached, p.link).id });
    },
  ],
  [
    "POST",
    /^\/(\d+)\/photos$/,
    (ctx, m) => {
      pageToken(ctx, m[1]!);
      const p = params(ctx);
      const file = p.source as { size?: number } | undefined;
      if (!p.url && !(file && file.size))
        return fail(S, 400, { message: "(#324) Missing or invalid image file" });
      const photoId = ids.next();
      const source = p.url ? String(p.url) : `upload:${photoId}`;
      photos.set(photoId, { page: m[1]!, alt: p.alt_text_custom, source });
      // published=false keeps the photo out of the feed until a post attaches it.
      if (p.published === false || p.published === "false") return send(ctx, 200, { id: photoId });
      const post = createFbPost(m[1]!, String(p.caption ?? p.message ?? ""), [source]);
      send(ctx, 200, { id: photoId, post_id: post.id });
    },
  ],
  [
    "POST",
    /^\/(\d+)\/videos$/,
    (ctx, m) => {
      pageToken(ctx, m[1]!);
      const p = params(ctx);
      const file = p.source as { size?: number } | undefined;
      if (!p.file_url && !(file && file.size))
        return fail(S, 400, { message: "(#100) A video file (source) or file_url is required" });
      const videoId = ids.next();
      createFbPost(m[1]!, String(p.description ?? p.title ?? ""), [
        String(p.file_url ?? `upload:${videoId}`),
      ]);
      fbVideos.set(videoId, m[1]!);
      send(ctx, 200, { id: videoId });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/(?:feed|published_posts)$/,
    (ctx, m) => {
      pageToken(ctx, m[1]!);
      send(ctx, 200, listFeed(ctx));
    },
  ],
  [
    "POST",
    /^\/(\d+)\/media$/,
    (ctx, m) => {
      accessToken(ctx);
      if (m[1] !== META_IG.id) return notFound(m[1]!);
      const p = params(ctx);
      const type = String(p.media_type ?? "IMAGE");
      const carouselItem = p.is_carousel_item === true || p.is_carousel_item === "true";
      if (type === "CAROUSEL") {
        const children: string[] = Array.isArray(p.children)
          ? p.children.map(String)
          : String(p.children ?? "")
              .split(",")
              .filter(Boolean);
        if (children.length < 2 || children.length > 20)
          return fail(S, 400, { message: "(#100) A carousel needs between 2 and 20 children" });
        for (const id of children) {
          const child = containers.get(id);
          if (!child || !child.carouselItem)
            return fail(S, 400, { message: `(#100) Child ${id} is not a carousel item container` });
        }
        const id = ids.next();
        containers.set(id, {
          id,
          ig: m[1]!,
          caption: String(p.caption ?? ""),
          media_type: type,
          published: false,
          carouselItem: false,
          children,
          polls: 0,
        });
        return send(ctx, 200, { id });
      }
      if (type === "VIDEO" && !carouselItem)
        return fail(S, 400, {
          message: "(#100) media_type VIDEO is no longer supported for feed posts; use REELS",
        });
      if (type === "REELS" ? !p.video_url : !p.image_url && !p.video_url)
        return fail(S, 400, { message: "(#100) The parameter image_url or video_url is required" });
      if (carouselItem && p.caption)
        return fail(S, 400, {
          message: "(#100) Captions are set on the carousel container, not on its items",
        });
      const id = ids.next();
      containers.set(id, {
        id,
        ig: m[1]!,
        image_url: p.image_url,
        video_url: p.video_url,
        caption: String(p.caption ?? ""),
        media_type: type,
        published: false,
        carouselItem,
        children: [],
        alt: p.alt_text,
        polls: 0,
      });
      send(ctx, 200, { id });
    },
  ],
  [
    "POST",
    /^\/(\d+)\/media_publish$/,
    (ctx, m) => {
      accessToken(ctx);
      const c = containers.get(String(params(ctx).creation_id));
      if (!c || c.ig !== m[1]) return fail(S, 400, { message: "(#100) Invalid creation_id" });
      if (c.published) return fail(S, 400, { message: "Media ID is not available" });
      if (c.carouselItem)
        return fail(S, 400, { message: "(#100) A carousel item cannot be published on its own" });
      if (containerStatus(c) !== "FINISHED")
        return fail(S, 400, {
          message: "(#9007) The media is not ready for publishing, please wait for a moment",
        });
      c.published = true;
      const id = ids.next();
      igMedia.push({
        id,
        caption: c.caption,
        timestamp: iso(),
        permalink: `https://www.instagram.com/p/${id}/`,
        media_type: c.media_type,
        media_url: c.image_url ?? c.video_url ?? "",
      });
      recordPosted({
        id,
        service: S,
        network: "instagram",
        accountId: c.ig,
        text: c.caption,
        mediaIds:
          c.children.length > 0
            ? c.children.map((k) => containers.get(k)?.image_url ?? containers.get(k)?.video_url ?? "")
            : [c.image_url ?? c.video_url ?? ""],
        url: `https://www.instagram.com/p/${id}/`,
      });
      send(ctx, 200, { id });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/media$/,
    (ctx, m) => {
      accessToken(ctx);
      if (m[1] !== META_IG.id) return notFound(m[1]!);
      send(ctx, 200, {
        data: [...igMedia].reverse().map((x) => ({
          id: x.id,
          caption: x.caption,
          timestamp: x.timestamp,
          permalink: x.permalink,
          media_type: x.media_type,
        })),
        paging: { cursors: { before: "", after: "" } },
      });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/content_publishing_limit$/,
    (ctx) => {
      accessToken(ctx);
      send(ctx, 200, {
        data: [{ quota_usage: igMedia.length, config: { quota_total: 100, quota_duration: 86400 } }],
      });
    },
  ],
  [
    "GET",
    /^\/(\d+(?:_\d+)?)\/insights$/,
    (ctx, m) => {
      accessToken(ctx);
      const id = m[1]!;
      const known =
        id === META_PAGE.id ||
        id === META_IG.id ||
        fbPosts.some((p) => p.id === id) ||
        igMedia.some((x) => x.id === id);
      if (!known) return notFound(id);
      send(ctx, 200, insightsFor(ctx, id, ctx.query.get("period") ?? "lifetime"));
    },
  ],
  [
    "POST",
    /^\/(\d+(?:_\d+)?)\/comments$/,
    (ctx, m) => {
      const target = m[1]!;
      const message = String(params(ctx).message ?? "");
      const onInstagram = igMedia.some((x) => x.id === target);
      const page = fbVideos.get(target) ?? fbPosts.find((p) => p.id === target)?.id.split("_")[0];
      if (onInstagram) accessToken(ctx);
      else if (page) pageToken(ctx, page);
      else return notFound(target);
      if (!message) return fail(S, 400, { message: "(#100) The parameter message is required" });
      const id = onInstagram ? ids.next() : `${target.split("_").pop()}_${ids.next()}`;
      recordPosted({
        id,
        service: S,
        network: onInstagram ? "instagram" : "facebook",
        accountId: onInstagram ? META_IG.id : page!,
        text: message,
        mediaIds: [],
        url: urlOf(id),
        extra: { replyTo: target },
      });
      send(ctx, 200, { id });
    },
  ],
  [
    "DELETE",
    /^\/(\d+_\d+)$/,
    (ctx, m) => {
      accessToken(ctx);
      const at = fbPosts.findIndex((p) => p.id === m[1]);
      if (at === -1) return notFound(m[1]!);
      fbPosts.splice(at, 1);
      send(ctx, 200, { success: true });
    },
  ],
  [
    "GET",
    /^\/(\d+(?:_\d+)?)$/,
    (ctx, m) => {
      const rec = accessToken(ctx);
      const id = m[1]!;
      const fields = (ctx.query.get("fields") ?? "").split(",").filter(Boolean);
      const pick = (all: Record<string, unknown>) => ({
        id,
        ...Object.fromEntries(Object.entries(all).filter(([k]) => fields.length === 0 || fields.includes(k))),
      });
      if (id === META_PAGE.id) {
        return send(
          ctx,
          200,
          pick({
            name: META_PAGE.name,
            followers_count: 200 + fbPosts.length,
            fan_count: 190 + fbPosts.length,
            instagram_business_account: { id: META_IG.id },
          }),
        );
      }
      if (id === META_IG.id)
        return send(
          ctx,
          200,
          pick({
            username: META_IG.username,
            name: META_PAGE.name,
            followers_count: 400 + igMedia.length,
            media_count: igMedia.length,
          }),
        );
      if (id === META_USER.id) return send(ctx, 200, pick({ name: META_USER.name }));
      const c = containers.get(id);
      if (c) {
        c.polls += 1;
        const status = containerStatus(c);
        return send(ctx, 200, {
          id,
          status_code: status,
          ...(status === "ERROR" ? { status: "Error: Media upload has failed (2207003)" } : {}),
        });
      }
      const post = fbPosts.find((p) => p.id === id);
      if (post)
        return send(
          ctx,
          200,
          pick({ message: post.message, created_time: post.created_time, permalink_url: urlOf(id) }),
        );
      const ig = igMedia.find((x) => x.id === id);
      if (ig)
        return send(
          ctx,
          200,
          pick({
            caption: ig.caption,
            timestamp: ig.timestamp,
            permalink: ig.permalink,
            media_type: ig.media_type,
          }),
        );
      void rec;
      notFound(id);
    },
  ],
];

function meAccounts(ctx: Ctx, rec: TokenRecord) {
  if (rec.meta.kind === "page") return fail(S, 400, { message: "(#100) Pages cannot list accounts" });
  const extra = morePages.map((name, i) => ({ id: String(200000000000002n + BigInt(i)), name }));
  send(ctx, 200, {
    data: [META_PAGE, ...extra].map(({ id, name }) => ({
      id,
      name,
      access_token: issueToken(S, id, {
        prefix: "mock_fb_pg_",
        ttlSeconds: null,
        meta: { kind: "page" },
      }).token,
      category: "Software",
      tasks: ["ANALYZE", "ADVERTISE", "MODERATE", "CREATE_CONTENT", "MANAGE"],
      // No host of a network: the Studio must not ask for it.
      ...(id === META_PAGE.id
        ? {}
        : { picture: { data: { url: `https://pictures.example.com/${id}.jpg` } } }),
    })),
    paging: { cursors: { before: "", after: "" } },
  });
}

const routes = defineRoutes(S, table);
export const metaApi = async (ctx: Ctx) => {
  unversion(ctx);
  return routes(ctx);
};

const authRoutes = defineRoutes(S, [
  [
    "GET",
    /^\/dialog\/oauth$/,
    (ctx) => {
      consentRedirect(ctx, {
        service: S,
        required: ["client_id", "redirect_uri", "state"],
        denied: { error: "access_denied", description: "Permissions error" },
      });
    },
  ],
]);
export const metaAuth = async (ctx: Ctx) => {
  unversion(ctx);
  return authRoutes(ctx);
};
