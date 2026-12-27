import { type Ctx, bearer, params, send } from "../http";
import { fail } from "../errors";
import { onReset, recordPosted } from "../state";
import { type TokenRecord, isLive, issueToken, lookupToken, takeCode } from "../tokens";
import { defineRoutes } from "../routes";
import { consentRedirect, counter, seeded } from "./common";

const S = "threads";
export const THREADS_ACCOUNT = { id: "400000000000001", username: "studio_mock" };
const MAX_TEXT = 500;

interface Container {
  id: string;
  media_type: string;
  text: string;
  image_url?: string;
  video_url?: string;
  publishedId?: string;
  carouselItem: boolean;
  children: string[];
  link?: string;
  replyTo?: string;
  alt?: string;
  polls: number;
}

/** Containers whose media address contains this text end in ERROR, to test a rejected file. */
export const THREADS_FAIL_MARKER = "mock-fail";

function containerStatus(c: Container): string {
  if (c.publishedId) return "PUBLISHED";
  if (`${c.image_url ?? ""}${c.video_url ?? ""}`.includes(THREADS_FAIL_MARKER)) return "ERROR";
  if (c.children.some((k) => containerStatus(containers.get(k)!) !== "FINISHED")) return "IN_PROGRESS";
  if (c.video_url && c.polls < 3) return "IN_PROGRESS";
  return "FINISHED";
}
interface Thread {
  id: string;
  media_type: string;
  text: string;
  timestamp: string;
  permalink: string;
  replyTo?: string;
}
let containers = new Map<string, Container>();
let threads: Thread[] = [];
const ids = counter(17900000000000000n);
onReset(() => {
  containers = new Map();
  threads = [];
  ids.reset();
});

const unversion = (ctx: Ctx) => {
  ctx.path = ctx.path.replace(/^\/v\d+\.\d+(?=\/|$)/, "") || "/";
};

function user(ctx: Ctx): TokenRecord {
  const raw = (params(ctx).access_token as string | undefined) ?? bearer(ctx);
  const rec = lookupToken(S, raw);
  if (!isLive(rec)) return fail(S, 401);
  return rec;
}

function insights(ctx: Ctx, id: string) {
  const metrics = (ctx.query.get("metric") ?? "").split(",").filter(Boolean);
  return {
    data: metrics.map((name) => ({
      name,
      period: "lifetime",
      values: [{ value: seeded(id + name, 500) }],
      title: name,
      description: `Mock value for ${name}`,
      id: `${id}/insights/${name}/lifetime`,
    })),
  };
}

const api = defineRoutes(S, [
  [
    "POST",
    /^\/oauth\/access_token$/,
    (ctx) => {
      const p = params(ctx);
      const data = takeCode(S, String(p.code ?? ""));
      if (!data || data.redirect_uri !== p.redirect_uri)
        return send(ctx, 400, {
          error_type: "OAuthException",
          code: 400,
          error_message: "Invalid authorization code",
        });
      const t = issueToken(S, THREADS_ACCOUNT.id, {
        prefix: "mock_th_st_",
        ttlSeconds: 3600,
        scope: data.scope,
      });
      send(ctx, 200, { access_token: t.token, token_type: "bearer", user_id: Number(THREADS_ACCOUNT.id) });
    },
  ],
  [
    "GET",
    /^\/access_token$/,
    (ctx) => {
      const p = params(ctx);
      const rec = lookupToken(S, String(p.access_token ?? ""));
      if (p.grant_type !== "th_exchange_token" || !isLive(rec))
        return send(ctx, 400, {
          error: {
            message: "Error validating access token",
            type: "OAuthException",
            code: 190,
            fbtrace_id: "A0mockTrace0000000",
          },
        });
      const t = issueToken(S, rec.subject, { prefix: "mock_th_ll_", ttlSeconds: 5184000, scope: rec.scope });
      send(ctx, 200, { access_token: t.token, token_type: "bearer", expires_in: 5184000 });
    },
  ],
  [
    "GET",
    /^\/refresh_access_token$/,
    (ctx) => {
      const p = params(ctx);
      const rec = lookupToken(S, String(p.access_token ?? ""));
      if (p.grant_type !== "th_refresh_token" || !isLive(rec))
        return send(ctx, 400, {
          error: {
            message: "Error validating access token",
            type: "OAuthException",
            code: 190,
            fbtrace_id: "A0mockTrace0000000",
          },
        });
      const t = issueToken(S, rec.subject, { prefix: "mock_th_ll_", ttlSeconds: 5184000, scope: rec.scope });
      send(ctx, 200, { access_token: t.token, token_type: "bearer", expires_in: 5184000 });
    },
  ],
  [
    "GET",
    /^\/me$/,
    (ctx) => {
      user(ctx);
      const fields = (ctx.query.get("fields") ?? "id,username").split(",");
      send(
        ctx,
        200,
        Object.fromEntries(
          Object.entries({ id: THREADS_ACCOUNT.id, username: THREADS_ACCOUNT.username }).filter(([k]) =>
            fields.includes(k),
          ),
        ),
      );
    },
  ],
  [
    "POST",
    /^\/(\d+)\/threads$/,
    (ctx, m) => {
      user(ctx);
      if (m[1] !== THREADS_ACCOUNT.id)
        return fail(S, 400, { message: "Unsupported post request. Object does not exist" });
      const p = params(ctx);
      const type = String(p.media_type ?? "TEXT");
      const text = String(p.text ?? "");
      if (!["TEXT", "IMAGE", "VIDEO", "CAROUSEL"].includes(type))
        return fail(S, 400, { message: "Invalid media_type" });
      if (Array.from(text).length > MAX_TEXT)
        return fail(S, 400, { message: `The text is too long. The maximum is ${MAX_TEXT} characters.` });
      if (type === "TEXT" && !text) return fail(S, 400, { message: "text is required for a TEXT thread" });
      if (type === "IMAGE" && !p.image_url)
        return fail(S, 400, { message: "image_url is required for an IMAGE thread" });
      if (type === "VIDEO" && !p.video_url)
        return fail(S, 400, { message: "video_url is required for a VIDEO thread" });
      const carouselItem = p.is_carousel_item === true || p.is_carousel_item === "true";
      const children: string[] =
        type === "CAROUSEL"
          ? Array.isArray(p.children)
            ? p.children.map(String)
            : String(p.children ?? "")
                .split(",")
                .filter(Boolean)
          : [];
      if (type === "CAROUSEL") {
        if (children.length < 2 || children.length > 20)
          return fail(S, 400, { message: "A carousel needs between 2 and 20 children" });
        for (const k of children)
          if (!containers.get(k)?.carouselItem)
            return fail(S, 400, { message: `Child ${k} is not a carousel item container` });
      }
      if (p.link_attachment && type !== "TEXT")
        return fail(S, 400, { message: "link_attachment is only supported for TEXT threads" });
      if (p.reply_to_id && !threads.some((t) => t.id === String(p.reply_to_id)))
        return fail(S, 400, { message: "The thread you replied to does not exist" });
      const id = ids.next();
      containers.set(id, {
        id,
        media_type: type,
        text,
        image_url: p.image_url,
        video_url: p.video_url,
        carouselItem,
        children,
        link: p.link_attachment,
        replyTo: p.reply_to_id === undefined ? undefined : String(p.reply_to_id),
        alt: p.alt_text,
        polls: 0,
      });
      send(ctx, 200, { id });
    },
  ],
  [
    "POST",
    /^\/(\d+)\/threads_publish$/,
    (ctx, m) => {
      user(ctx);
      const c = containers.get(String(params(ctx).creation_id));
      if (!c || m[1] !== THREADS_ACCOUNT.id) return fail(S, 400, { message: "Invalid creation_id" });
      if (!c.publishedId) {
        if (c.carouselItem)
          return fail(S, 400, { message: "A carousel item cannot be published on its own" });
        if (containerStatus(c) !== "FINISHED")
          return fail(S, 400, { message: "The media is not ready for publishing, please wait for a moment" });
        c.publishedId = ids.next();
        const permalink = `https://www.threads.com/@${THREADS_ACCOUNT.username}/post/${c.publishedId}`;
        threads.push({
          id: c.publishedId,
          media_type: c.media_type,
          text: c.text,
          timestamp: new Date().toISOString().replace(/\.\d+Z$/, "+0000"),
          permalink,
          replyTo: c.replyTo,
        });
        recordPosted({
          id: c.publishedId,
          service: S,
          network: "threads",
          accountId: THREADS_ACCOUNT.id,
          text: c.text,
          mediaIds:
            c.children.length > 0
              ? c.children.map((k) => containers.get(k)?.image_url ?? containers.get(k)?.video_url ?? "")
              : [c.image_url ?? c.video_url].filter((x): x is string => !!x),
          extra: { ...(c.link ? { link: c.link } : {}), ...(c.replyTo ? { replyTo: c.replyTo } : {}) },
          url: permalink,
        });
      }
      send(ctx, 200, { id: c.publishedId });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/threads$/,
    (ctx) => {
      user(ctx);
      const fields = (ctx.query.get("fields") ?? "id,text").split(",");
      const since = Number(ctx.query.get("since") ?? 0);
      const rows = [...threads]
        .reverse()
        .filter((t) => !t.replyTo)
        .filter((t) => !since || Date.parse(t.timestamp) >= since * 1000)
        .slice(0, Math.min(100, Number(ctx.query.get("limit") ?? 25)));
      send(ctx, 200, {
        data: rows.map((t) =>
          Object.fromEntries(
            Object.entries({
              id: t.id,
              media_type: t.media_type,
              text: t.text,
              permalink: t.permalink,
              timestamp: t.timestamp,
              username: THREADS_ACCOUNT.username,
            }).filter(([k]) => k === "id" || fields.includes(k)),
          ),
        ),
        paging: { cursors: { before: rows[0]?.id ?? "", after: rows[rows.length - 1]?.id ?? "" } },
      });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/threads_insights$/,
    (ctx, m) => {
      user(ctx);
      const metrics = (ctx.query.get("metric") ?? "").split(",").filter(Boolean);
      send(ctx, 200, {
        data: metrics.map((name) => ({
          name,
          period: "day",
          ...(name === "followers_count"
            ? { total_value: { value: 150 + threads.length } }
            : {
                values: [
                  {
                    value: seeded(m[1] + name, 300),
                    end_time: new Date().toISOString().replace(/\.\d+Z$/, "+0000"),
                  },
                ],
              }),
          title: name,
          description: `Mock value for ${name}`,
          id: `${m[1]}/insights/${name}/day`,
        })),
      });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/threads_publishing_limit$/,
    (ctx) => {
      user(ctx);
      send(ctx, 200, {
        data: [{ quota_usage: threads.length, config: { quota_total: 250, quota_duration: 86400 } }],
      });
    },
  ],
  [
    "GET",
    /^\/(\d+)\/insights$/,
    (ctx, m) => {
      user(ctx);
      if (!threads.some((t) => t.id === m[1]))
        return fail(S, 400, { message: "Unsupported get request. Object does not exist" });
      send(ctx, 200, insights(ctx, m[1]!));
    },
  ],
  [
    "DELETE",
    /^\/(\d+)$/,
    (ctx, m) => {
      user(ctx);
      const at = threads.findIndex((t) => t.id === m[1]);
      if (at === -1) return fail(S, 400, { message: "Unsupported delete request. Object does not exist" });
      threads.splice(at, 1);
      send(ctx, 200, { success: true, deleted_id: m[1] });
    },
  ],
  [
    "GET",
    /^\/(\d+)$/,
    (ctx, m) => {
      user(ctx);
      const c = containers.get(m[1]!);
      if (c) {
        c.polls += 1;
        const status = containerStatus(c);
        return send(ctx, 200, {
          id: c.id,
          status,
          ...(status === "ERROR" ? { error_message: "The media could not be processed" } : {}),
        });
      }
      const t = threads.find((x) => x.id === m[1]);
      if (t)
        return send(ctx, 200, {
          id: t.id,
          text: t.text,
          timestamp: t.timestamp,
          permalink: t.permalink,
          media_type: t.media_type,
        });
      fail(S, 400, { message: "Unsupported get request. Object does not exist" });
    },
  ],
]);

export const threadsApi = async (ctx: Ctx) => {
  unversion(ctx);
  return api(ctx);
};

export const threadsAuth = defineRoutes(S, [
  [
    "GET",
    /^\/oauth\/authorize$/,
    (ctx) => {
      consentRedirect(ctx, {
        service: S,
        required: ["client_id", "redirect_uri", "response_type"],
        denied: { error: "access_denied", description: "The user denied the request" },
      });
    },
  ],
]);
