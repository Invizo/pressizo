import { createHash } from "node:crypto";
import { type Ctx, body, bearer, header, send } from "../http";
import { fail } from "../errors";
import { onReset, recordPosted } from "../state";
import { type TokenRecord, isLive, issueToken, lookupToken, revokeToken, takeCode } from "../tokens";
import { defineRoutes } from "../routes";
import { consentRedirect, counter, seeded } from "./common";

const S = "x";
export const X_ACCOUNT = { id: "1000000001", name: "Studio Mock", username: "studio_mock" };

interface Tweet {
  id: string;
  text: string;
  created_at: string;
  media_ids: string[];
}
interface Media {
  id: string;
  media_key: string;
  media_type: string;
  total_bytes: number;
  category: string;
  received: number;
  finalized: boolean;
  polls: number;
  alt?: string;
}

let tweets: Tweet[] = [];
let media = new Map<string, Media>();
let idempotent = new Map<string, { status: number; body: unknown }>();
const tweetIds = counter(1900000000000000000n);
const mediaIds = counter(1800000000000000000n);
onReset(() => {
  tweets = [];
  media = new Map();
  idempotent = new Map();
  tweetIds.reset();
  mediaIds.reset();
});

function user(ctx: Ctx, scope?: string): TokenRecord {
  const rec = lookupToken(S, bearer(ctx));
  if (!isLive(rec)) return fail(S, 401);
  if (scope && !rec.scope?.split(" ").includes(scope))
    fail(S, 403, { message: `Your token is missing required scopes: ${scope}` });
  return rec;
}

/** Weighted length as X counts it: links are 23, emoji and most non-Latin characters 2 (docs.x.com counting characters). */
export function xLength(text: string): number {
  const light: Array<[number, number]> = [
    [0, 4351],
    [8192, 8205],
    [8208, 8223],
    [8242, 8247],
  ];
  let total = 0;
  const add = (part: string) => {
    for (const ch of part) {
      const cp = ch.codePointAt(0)!;
      total += light.some(([a, b]) => cp >= a && cp <= b) ? 1 : 2;
    }
  };
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/\S+/g)) {
    add(text.slice(last, m.index));
    total += 23;
    last = m.index + m[0].length;
  }
  add(text.slice(last));
  return total;
}

function metrics(id: string) {
  return {
    retweet_count: seeded(id + "rt", 20),
    reply_count: seeded(id + "re", 15),
    like_count: seeded(id + "li", 120),
    quote_count: seeded(id + "qu", 8),
    bookmark_count: seeded(id + "bo", 12),
    impression_count: 200 + seeded(id + "im", 5000),
  };
}

const bad = (detail: string) => fail(S, 400, { message: detail });

export const xApi = defineRoutes(S, [
  [
    "POST",
    /^\/2\/oauth2\/token$/,
    (ctx) => {
      const b = body(ctx);
      if (b.grant_type === "authorization_code") {
        const data = takeCode(S, b.code);
        if (!data || data.redirect_uri !== b.redirect_uri)
          return send(ctx, 400, {
            error: "invalid_request",
            error_description: "Value passed for the authorization code was invalid.",
          });
        const verifier = String(b.code_verifier ?? "");
        const expected =
          data.method === "plain" ? verifier : createHash("sha256").update(verifier).digest("base64url");
        if (!data.challenge || expected !== data.challenge)
          return send(ctx, 400, {
            error: "invalid_request",
            error_description: "Value passed for the code verifier was invalid.",
          });
        return issue(ctx, data.scope);
      }
      if (b.grant_type === "refresh_token") {
        const old = lookupToken(S, b.refresh_token, "refresh");
        if (!isLive(old))
          return send(ctx, 400, {
            error: "invalid_request",
            error_description: "Value passed for the refresh token was invalid.",
          });
        revokeToken(old.token);
        return issue(ctx, old.scope ?? "");
      }
      return send(ctx, 400, {
        error: "unsupported_grant_type",
        error_description: "grant_type must be authorization_code or refresh_token",
      });
    },
  ],
  [
    "POST",
    /^\/2\/oauth2\/revoke$/,
    (ctx) => {
      const b = body(ctx);
      revokeToken(String(b.token ?? ""));
      send(ctx, 200, { revoked: true });
    },
  ],
  [
    "GET",
    /^\/2\/users\/me$/,
    (ctx) => {
      user(ctx, "users.read");
      const fields = ctx.query.get("user.fields") ?? "";
      send(ctx, 200, {
        data: {
          ...X_ACCOUNT,
          ...(fields.includes("public_metrics")
            ? {
                public_metrics: {
                  followers_count: 120 + tweets.length,
                  following_count: 80,
                  listed_count: 2,
                  post_count: tweets.length,
                },
              }
            : {}),
        },
      });
    },
  ],
  [
    "POST",
    /^\/2\/media\/upload\/initialize$/,
    (ctx) => {
      user(ctx, "media.write");
      const b = body(ctx);
      if (!b.media_type || !b.total_bytes) bad("media_type and total_bytes are required");
      const id = mediaIds.next();
      media.set(id, {
        id,
        media_key: `3_${id}`,
        media_type: b.media_type,
        total_bytes: Number(b.total_bytes),
        category: b.media_category ?? "tweet_image",
        received: 0,
        finalized: false,
        polls: 0,
      });
      send(ctx, 200, { data: { id, media_key: `3_${id}`, expires_after_secs: 86400 } });
    },
  ],
  [
    "POST",
    /^\/2\/media\/upload\/(\d+)\/append$/,
    (ctx, m) => {
      user(ctx, "media.write");
      const item = media.get(m[1]!);
      if (!item) return bad("Unknown media id");
      // Docs show multipart (segment_index + media file part); JSON with a base64 media field is also accepted.
      const multipart = (header(ctx, "content-type") ?? "").includes("multipart/form-data");
      const b = ctx.raw.length && !multipart ? body(ctx) : {};
      item.received += typeof b.media === "string" ? Buffer.from(b.media, "base64").length : ctx.raw.length;
      send(ctx, 200, { data: { expires_at: Math.floor(Date.now() / 1000) + 86400 } });
    },
  ],
  [
    "POST",
    /^\/2\/media\/upload\/(\d+)\/finalize$/,
    (ctx, m) => {
      user(ctx, "media.write");
      const item = media.get(m[1]!);
      if (!item) return bad("Unknown media id");
      item.finalized = true;
      const isVideo = item.category.includes("video");
      send(ctx, 200, {
        data: {
          id: item.id,
          media_key: item.media_key,
          size: item.received || item.total_bytes,
          expires_after_secs: 86400,
          ...(isVideo ? { processing_info: { state: "pending", check_after_secs: 1 } } : {}),
        },
      });
    },
  ],
  [
    "GET",
    /^\/2\/media\/upload$/,
    (ctx) => {
      user(ctx, "media.write");
      const item = media.get(ctx.query.get("media_id") ?? "");
      if (!item) return bad("Unknown media id");
      item.polls += 1;
      send(ctx, 200, {
        data: {
          id: item.id,
          media_key: item.media_key,
          processing_info: { state: "succeeded", progress_percent: 100 },
        },
      });
    },
  ],
  [
    "POST",
    /^\/2\/media\/metadata$/,
    (ctx) => {
      user(ctx, "media.write");
      const b = body(ctx);
      const item = media.get(String(b.id ?? ""));
      if (!item) return bad("Unknown media id");
      const alt = b.metadata?.alt_text?.text;
      if (typeof alt !== "string" || alt.length > 1000) bad("alt_text.text must be 1000 characters or fewer");
      item.alt = alt;
      send(ctx, 200, { data: { id: item.id, associated_metadata: { alt_text: { text: alt } } } });
    },
  ],
  [
    "POST",
    /^\/2\/tweets$/,
    (ctx) => {
      user(ctx, "tweet.write");
      const key = header(ctx, "idempotency-key");
      if (key && idempotent.has(key)) {
        const prev = idempotent.get(key)!;
        return send(ctx, prev.status, prev.body);
      }
      const b = body(ctx);
      const text = typeof b.text === "string" ? b.text : "";
      const ids: string[] = b.media?.media_ids ?? [];
      if (!text && ids.length === 0) bad("A post needs text or media");
      if (xLength(text) > 280)
        return send(ctx, 400, {
          title: "Invalid Request",
          type: "https://api.x.com/2/problems/invalid-request",
          status: 400,
          detail: "Post text is too long. The maximum is 280 characters (links count as 23).",
        });
      for (const id of ids)
        if (!media.get(id)?.finalized) bad(`Media id ${id} is not uploaded and finalized`);
      const replyTo: string | undefined = b.reply?.in_reply_to_tweet_id;
      if (replyTo && !tweets.some((t) => t.id === replyTo))
        bad(`The post ${replyTo} you replied to does not exist`);
      const id = tweetIds.next();
      const tweet: Tweet = { id, text, created_at: new Date().toISOString(), media_ids: ids };
      tweets.push(tweet);
      recordPosted({
        id,
        service: S,
        network: "x",
        accountId: X_ACCOUNT.id,
        text,
        mediaIds: ids,
        url: `https://x.com/${X_ACCOUNT.username}/status/${id}`,
        extra: replyTo ? { replyTo } : {},
      });
      const out = { status: 201, body: { data: { id, text, edit_history_post_ids: [id] } } };
      if (key) idempotent.set(key, out);
      send(ctx, out.status, out.body);
    },
  ],
  [
    "DELETE",
    /^\/2\/tweets\/(\d+)$/,
    (ctx, m) => {
      user(ctx, "tweet.write");
      const at = tweets.findIndex((t) => t.id === m[1]);
      if (at === -1) return fail(S, 404, { message: "Could not find tweet with id: " + m[1] });
      tweets.splice(at, 1);
      send(ctx, 200, { data: { deleted: true } });
    },
  ],
  [
    "GET",
    /^\/2\/users\/(\d+)\/tweets$/,
    (ctx, m) => {
      user(ctx, "tweet.read");
      if (m[1] !== X_ACCOUNT.id) return fail(S, 404, { message: "Could not find user" });
      const max = Math.min(100, Math.max(5, Number(ctx.query.get("max_results") ?? 10)));
      const start = ctx.query.get("start_time");
      const list = [...tweets]
        .reverse()
        .filter((t) => !start || Date.parse(t.created_at) >= Date.parse(start))
        .slice(0, max);
      send(ctx, 200, {
        data: list.map((t) => ({
          id: t.id,
          text: t.text,
          created_at: t.created_at,
          edit_history_post_ids: [t.id],
        })),
        meta: {
          ...(list.length ? { newest_id: list[0]!.id, oldest_id: list[list.length - 1]!.id } : {}),
          result_count: list.length,
        },
      });
    },
  ],
  [
    "GET",
    /^\/2\/tweets$/,
    (ctx) => {
      user(ctx, "tweet.read");
      const ids = (ctx.query.get("ids") ?? "").split(",").filter(Boolean);
      const fields = ctx.query.get("tweet.fields") ?? "";
      const found = tweets.filter((t) => ids.includes(t.id));
      send(ctx, 200, {
        data: found.map((t) => ({
          id: t.id,
          text: t.text,
          edit_history_post_ids: [t.id],
          ...(fields.includes("public_metrics") ? { public_metrics: metrics(t.id) } : {}),
          ...(fields.includes("non_public_metrics")
            ? {
                non_public_metrics: {
                  impression_count: metrics(t.id).impression_count,
                  url_link_clicks: seeded(t.id + "ul", 40),
                  user_profile_clicks: seeded(t.id + "up", 30),
                },
              }
            : {}),
        })),
      });
    },
  ],
]);

function issue(ctx: Ctx, scope: string) {
  const access = issueToken(S, X_ACCOUNT.id, { prefix: "mock_x_at_", ttlSeconds: 7200, scope });
  const wantsRefresh = scope.split(" ").includes("offline.access");
  const refresh = wantsRefresh
    ? issueToken(S, X_ACCOUNT.id, { prefix: "mock_x_rt_", kind: "refresh", ttlSeconds: 180 * 86400, scope })
    : null;
  return send(ctx, 200, {
    token_type: "bearer",
    expires_in: 7200,
    access_token: access.token,
    scope,
    ...(refresh ? { refresh_token: refresh.token } : {}),
  });
}

export const xAuth = defineRoutes(S, [
  [
    "GET",
    /^\/i\/oauth2\/authorize$/,
    (ctx) => {
      consentRedirect(ctx, {
        service: S,
        required: [
          "response_type",
          "client_id",
          "redirect_uri",
          "state",
          "code_challenge",
          "code_challenge_method",
        ],
        denied: { error: "access_denied", description: "The user denied the request." },
        extra: (q) => ({ challenge: q.get("code_challenge"), method: q.get("code_challenge_method") }),
      });
    },
  ],
]);
