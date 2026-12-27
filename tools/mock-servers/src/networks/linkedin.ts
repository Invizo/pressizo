import { type Ctx, body, bearer, header, send } from "../http";
import { fail } from "../errors";
import { onReset, recordPosted } from "../state";
import { type TokenRecord, isLive, issueToken, lookupToken, revokeToken, takeCode } from "../tokens";
import { defineRoutes } from "../routes";
import { consentRedirect, counter, seeded } from "./common";

const S = "linkedin";
export const LINKEDIN_MEMBER = {
  sub: "mockperson01",
  name: "Studio Mock",
  given_name: "Studio",
  family_name: "Mock",
};
export const LINKEDIN_ORG = { id: 5000001, localizedName: "Mock Company Page", vanityName: "mock-company" };

interface Post {
  id: string;
  author: string;
  commentary: string;
  lifecycleState: string;
  visibility: string;
  content?: unknown;
  distribution: unknown;
  createdAt: number;
}

let posts: Post[] = [];
let images = new Map<string, { owner: string; uploaded: number }>();
let videos = new Map<
  string,
  {
    owner: string;
    size: number;
    parts: number;
    uploaded: number;
    etags: string[];
    finalized: boolean;
    polls: number;
  }
>();
const videoIds = counter(0n);
const shareIds = counter(7000000000000000000n);
const imageIds = counter(0n);
onReset(() => {
  posts = [];
  images = new Map();
  videos = new Map();
  videoIds.reset();
  shareIds.reset();
  imageIds.reset();
});

/**
 * What each kind of developer app can ask for. A new app with the Community Management API may have no other
 * product, so the sign-in permissions and the company-page ones never come together.
 * learn.microsoft.com/en-us/linkedin: marketing/increasing-access, shared/authentication/getting-access and
 * marketing/community-management/community-management-overview (question 4).
 */
const APP_SCOPES = [
  ["openid", "profile", "email", "w_member_social"],
  [
    "r_basicprofile",
    "r_organization_followers",
    "r_organization_social",
    "r_organization_social_feed",
    "rw_organization_admin",
    "w_member_social",
    "w_member_social_feed",
    "w_organization_social",
    "w_organization_social_feed",
  ],
];

/** The signed-in member. `needs` is the permission the call takes; a token made without one has them all. */
function member(ctx: Ctx, needs?: string): TokenRecord {
  const rec = lookupToken(S, bearer(ctx));
  if (!isLive(rec))
    return fail(S, 401, { message: bearer(ctx) ? "Invalid access token" : "Empty access token" });
  if (needs && rec.scope && !rec.scope.split(/[ ,]+/).includes(needs))
    return fail(S, 403, { message: "Not enough permissions to access this resource" });
  return rec;
}

/** /rest calls need a Linkedin-Version (YYYYMM) and the Rest.li protocol header. */
function restHeaders(ctx: Ctx): void {
  const v = header(ctx, "linkedin-version");
  if (!v || !/^\d{6}$/.test(v))
    fail(S, 400, { message: "Missing or invalid Linkedin-Version header (expected YYYYMM)" });
}

const memberUrn = `urn:li:person:${LINKEDIN_MEMBER.sub}`;
const orgUrn = `urn:li:organization:${LINKEDIN_ORG.id}`;

const rest = (ctx: Ctx, needs?: string) => {
  member(ctx, needs);
  restHeaders(ctx);
};

export const linkedinApi = defineRoutes(S, [
  [
    "POST",
    /^\/oauth\/v2\/accessToken$/,
    (ctx) => {
      const b = body(ctx);
      if (b.grant_type === "refresh_token") {
        const old = lookupToken(S, b.refresh_token, "refresh");
        if (!isLive(old))
          return send(ctx, 400, {
            error: "invalid_request",
            error_description: "The provided refresh token is invalid or has expired",
          });
        const t = issueToken(S, memberUrn, { prefix: "mock_li_at_", ttlSeconds: 5184000, scope: old.scope });
        return send(ctx, 200, {
          access_token: t.token,
          expires_in: 5184000,
          refresh_token: old.token,
          refresh_token_expires_in: Math.round((old.expiresAt - Date.now()) / 1000),
          scope: (old.scope ?? "").replace(/ /g, ","),
        });
      }
      const data = b.grant_type === "authorization_code" ? takeCode(S, b.code) : undefined;
      if (!data || data.redirect_uri !== b.redirect_uri) {
        return send(ctx, 400, {
          error: b.grant_type === "authorization_code" ? "invalid_request" : "unsupported_grant_type",
          error_description:
            "Unable to retrieve access token: appid/redirect uri/code verifier does not match authorization code. Or authorization code expired. Or external member binding exists",
        });
      }
      const t = issueToken(S, memberUrn, { prefix: "mock_li_at_", ttlSeconds: 5184000, scope: data.scope });
      // Refresh tokens are issued to approved partner apps only; the mock behaves like such an app.
      const refresh = issueToken(S, memberUrn, {
        prefix: "mock_li_rt_",
        kind: "refresh",
        ttlSeconds: 31536000,
        scope: data.scope,
      });
      send(ctx, 200, {
        access_token: t.token,
        expires_in: 5184000,
        refresh_token: refresh.token,
        refresh_token_expires_in: 31536000,
        scope: data.scope.replace(/ /g, ","),
      });
    },
  ],
  [
    "POST",
    /^\/oauth\/v2\/revoke$/,
    (ctx) => {
      const b = body(ctx);
      revokeToken(String(b.token ?? ""));
      send(ctx, 200);
    },
  ],
  [
    "GET",
    /^\/v2\/userinfo$/,
    (ctx) => {
      member(ctx, "openid");
      send(ctx, 200, { ...LINKEDIN_MEMBER, locale: { country: "US", language: "en" } });
    },
  ],
  [
    "GET",
    /^\/v2\/me$/,
    (ctx) => {
      member(ctx, "r_basicprofile");
      send(ctx, 200, {
        id: LINKEDIN_MEMBER.sub,
        localizedFirstName: LINKEDIN_MEMBER.given_name,
        localizedLastName: LINKEDIN_MEMBER.family_name,
      });
    },
  ],
  [
    "GET",
    /^\/rest\/organizationAcls$/,
    (ctx) => {
      rest(ctx, "rw_organization_admin");
      send(ctx, 200, {
        paging: { start: 0, count: 10, links: [], total: 1 },
        elements: [
          { role: "ADMINISTRATOR", state: "APPROVED", roleAssignee: memberUrn, organization: orgUrn },
        ],
      });
    },
  ],
  [
    "GET",
    /^\/rest\/organizations\/(\d+)$/,
    (ctx, m) => {
      rest(ctx);
      if (Number(m[1]) !== LINKEDIN_ORG.id) return fail(S, 404, { message: "Organization not found" });
      send(ctx, 200, LINKEDIN_ORG);
    },
  ],
  [
    "POST",
    /^\/rest\/images$/,
    (ctx) => {
      rest(ctx);
      if (ctx.query.get("action") !== "initializeUpload")
        return fail(S, 400, { message: "Unsupported action" });
      const owner = body(ctx).initializeUploadRequest?.owner;
      if (typeof owner !== "string" || !/^urn:li:(person|organization):/.test(owner))
        return fail(S, 400, { message: "INVALID_URN_TYPE: owner" });
      const id = `D4D10AQ${imageIds.next().padStart(10, "0")}`;
      images.set(id, { owner, uploaded: 0 });
      send(ctx, 200, {
        value: {
          uploadUrlExpiresAt: Date.now() + 3600_000,
          uploadUrl: `${ctx.origin}/linkedin/upload/${id}`,
          image: `urn:li:image:${id}`,
        },
      });
    },
  ],
  [
    "PUT",
    /^\/upload\/([\w-]+)$/,
    (ctx, m) => {
      const vid = videos.get(m[1]!);
      if (vid) {
        const part = Number(ctx.query.get("part") ?? 0);
        vid.uploaded += ctx.raw.length;
        vid.etags[part] = `mock-etag-${m[1]}-${part}`;
        return send(ctx, 200, undefined, { etag: `mock-etag-${m[1]}-${part}` });
      }
      const img = images.get(m[1]!);
      if (!img) return fail(S, 404, { message: "Upload target not found" });
      img.uploaded = ctx.raw.length;
      send(ctx, 201);
    },
  ],
  [
    "POST",
    /^\/rest\/videos$/,
    (ctx) => {
      rest(ctx);
      const action = ctx.query.get("action");
      const b = body(ctx);
      if (action === "initializeUpload") {
        const req = b.initializeUploadRequest ?? {};
        if (typeof req.owner !== "string" || !/^urn:li:(person|organization):/.test(req.owner))
          return fail(S, 400, { message: "INVALID_URN_TYPE: owner" });
        const size = Number(req.fileSizeBytes);
        if (!Number.isFinite(size) || size < 1 || size > 500 * 1024 * 1024)
          return fail(S, 400, {
            message:
              "fileSizeBytes must be a positive size up to 500 MB (the real minimum, 75 KB, is not enforced here)",
          });
        const id = `C5505AQ${videoIds.next().padStart(10, "0")}`;
        // Parts of 4 MiB, byte ranges 0-4194303, 4194304-8388607 and so on.
        const part = 4 * 1024 * 1024;
        const parts = Math.max(1, Math.ceil(size / part));
        videos.set(id, { owner: req.owner, size, parts, uploaded: 0, etags: [], finalized: false, polls: 0 });
        return send(ctx, 200, {
          value: {
            uploadUrlsExpireAt: Date.now() + 3600_000,
            video: `urn:li:video:${id}`,
            uploadInstructions: Array.from({ length: parts }, (_, i) => ({
              uploadUrl: `${ctx.origin}/linkedin/upload/${id}?part=${i}`,
              firstByte: i * part,
              lastByte: Math.min(size, (i + 1) * part) - 1,
            })),
            uploadToken: "",
          },
        });
      }
      if (action === "finalizeUpload") {
        const req = b.finalizeUploadRequest ?? {};
        const vid = videos.get(String(req.video ?? "").replace("urn:li:video:", ""));
        if (!vid) return fail(S, 400, { message: "INVALID_VIDEO_ID" });
        const ids: string[] = req.uploadedPartIds ?? [];
        if (ids.length !== vid.parts || ids.some((id, i) => id !== vid.etags[i]))
          return fail(S, 400, {
            message: "MEDIA_ASSET_WAITING_UPLOAD: uploadedPartIds do not match the uploaded parts",
          });
        vid.finalized = true;
        return send(ctx, 200);
      }
      fail(S, 400, { message: "Unsupported action" });
    },
  ],
  [
    "GET",
    /^\/rest\/videos\/(.+)$/,
    (ctx, m) => {
      rest(ctx);
      const urn = decodeURIComponent(m[1]!);
      const vid = videos.get(urn.replace("urn:li:video:", ""));
      if (!vid) return fail(S, 404, { message: "Video not found" });
      vid.polls += 1;
      send(ctx, 200, {
        id: urn,
        owner: vid.owner,
        status: !vid.finalized ? "WAITING_UPLOAD" : vid.polls < 2 ? "PROCESSING" : "AVAILABLE",
      });
    },
  ],
  [
    "GET",
    /^\/rest\/images\/(.+)$/,
    (ctx, m) => {
      rest(ctx);
      const urn = decodeURIComponent(m[1]!);
      const img = images.get(urn.replace("urn:li:image:", ""));
      if (!img) return fail(S, 404, { message: "Image not found" });
      send(ctx, 200, {
        id: urn,
        owner: img.owner,
        status: img.uploaded > 0 ? "AVAILABLE" : "WAITING_UPLOAD",
        downloadUrl: `https://media.licdn.com/mock/${urn}`,
      });
    },
  ],
  [
    "POST",
    /^\/rest\/posts$/,
    (ctx) => {
      rest(ctx);
      const b = body(ctx);
      if (typeof b.author !== "string" || !/^urn:li:(person|organization):\w+$/.test(b.author))
        return send(ctx, 400, { status: 400, code: "INVALID_URN_TYPE", message: "Invalid author urn" });
      if (typeof b.commentary !== "string")
        return send(ctx, 400, { status: 400, code: "MISSING_FIELD", message: "commentary is required" });
      if (b.commentary.length > 3000)
        return send(ctx, 400, {
          status: 400,
          code: "FIELD_LENGTH_TOO_LONG",
          message: "commentary must be at most 3000 characters",
        });
      if (!b.visibility || !b.lifecycleState)
        return send(ctx, 400, {
          status: 400,
          code: "MISSING_FIELD",
          message: "visibility and lifecycleState are required",
        });
      const content = b.content as
        { media?: { id?: string }; multiImage?: { images?: Array<{ id?: string }> } } | undefined;
      const mediaIds: string[] = content?.multiImage?.images
        ? content.multiImage.images.map((i) => String(i.id))
        : content?.media?.id
          ? [content.media.id]
          : [];
      if (content?.multiImage && mediaIds.length < 2)
        return send(ctx, 400, {
          status: 400,
          code: "INVALID_VALUE_FOR_FIELD",
          message: "multiImage needs at least two images",
        });
      for (const mediaId of mediaIds) {
        const known = mediaId.startsWith("urn:li:video:")
          ? videos.get(mediaId.replace("urn:li:video:", ""))?.finalized
          : images.has(mediaId.replace("urn:li:image:", ""));
        if (!known)
          return send(ctx, 400, {
            status: 400,
            code: "INVALID_VALUE_FOR_FIELD",
            message: `Unknown media ${mediaId}`,
          });
      }
      const id = `urn:li:share:${shareIds.next()}`;
      posts.push({
        id,
        author: b.author,
        commentary: b.commentary,
        lifecycleState: b.lifecycleState,
        visibility: b.visibility,
        content: b.content,
        distribution: b.distribution ?? {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        createdAt: Date.now(),
      });
      recordPosted({
        id,
        service: S,
        network: "linkedin",
        accountId: b.author,
        text: b.commentary,
        mediaIds,
        url: `https://www.linkedin.com/feed/update/${id}/`,
      });
      send(ctx, 201, undefined, { "x-restli-id": id });
    },
  ],
  [
    "GET",
    /^\/rest\/posts$/,
    (ctx) => {
      rest(ctx);
      const author = ctx.query.get("author");
      if (ctx.query.get("q") !== "author" || !author)
        return fail(S, 400, { message: "q=author and author are required" });
      const count = Math.min(100, Number(ctx.query.get("count") ?? 10));
      const start = Number(ctx.query.get("start") ?? 0);
      const mine = posts.filter((p) => p.author === author).sort((a, b) => b.createdAt - a.createdAt);
      send(ctx, 200, {
        paging: { start, count, links: [], total: mine.length },
        elements: mine.slice(start, start + count).map(view),
      });
    },
  ],
  [
    "DELETE",
    /^\/rest\/posts\/(.+)$/,
    (ctx, m) => {
      rest(ctx);
      const at = posts.findIndex((x) => x.id === decodeURIComponent(m[1]!));
      if (at === -1) return fail(S, 404, { message: "Post not found" });
      posts.splice(at, 1);
      send(ctx, 204);
    },
  ],
  [
    "GET",
    /^\/rest\/posts\/(.+)$/,
    (ctx, m) => {
      rest(ctx);
      const p = posts.find((x) => x.id === decodeURIComponent(m[1]!));
      if (!p) return fail(S, 404, { message: "Post not found" });
      send(ctx, 200, view(p));
    },
  ],
  [
    "GET",
    /^\/rest\/organizationalEntityShareStatistics$/,
    (ctx) => {
      rest(ctx);
      const org = ctx.query.get("organizationalEntity");
      const asked = [...(ctx.query.get("shares") ?? "").matchAll(/urn:li:(?:share|ugcPost):\d+/g)].map(
        (x) => x[0],
      );
      const stat = (seed: string) => {
        const impressionCount = 100 + seeded(seed + "i", 4000);
        const clickCount = seeded(seed + "c", 80);
        const likeCount = seeded(seed + "l", 60);
        const commentCount = seeded(seed + "m", 10);
        const shareCount = seeded(seed + "s", 10);
        return {
          impressionCount,
          uniqueImpressionsCount: Math.floor(impressionCount * 0.8),
          clickCount,
          likeCount,
          commentCount,
          shareCount,
          engagement: (clickCount + likeCount + commentCount + shareCount) / impressionCount,
        };
      };
      const elements = asked.length
        ? asked
            .filter((id) => posts.some((p) => p.id === id))
            .map((id) => ({ organizationalEntity: org, share: id, totalShareStatistics: stat(id) }))
        : [{ organizationalEntity: org, totalShareStatistics: stat(String(org)) }];
      send(ctx, 200, {
        paging: { start: 0, count: elements.length, links: [], total: elements.length },
        elements,
      });
    },
  ],
  [
    "GET",
    /^\/rest\/networkSizes\/(.+)$/,
    (ctx, m) => {
      rest(ctx);
      if (ctx.query.get("edgeType") !== "COMPANY_FOLLOWED_BY_MEMBER")
        return fail(S, 400, { message: "edgeType must be COMPANY_FOLLOWED_BY_MEMBER" });
      send(ctx, 200, { firstDegreeSize: 300 + seeded(decodeURIComponent(m[1]!), 500) });
    },
  ],
  [
    "POST",
    /^\/rest\/socialActions\/(.+)\/comments$/,
    (ctx, m) => {
      rest(ctx);
      const target = decodeURIComponent(m[1]!);
      const b = body(ctx);
      const text = b.message?.text;
      if (!posts.some((p) => p.id === target))
        return send(ctx, 404, { status: 404, code: "NOT_FOUND", message: `Not found: ${target}` });
      if (b.object !== target || typeof b.actor !== "string" || typeof text !== "string" || !text)
        return send(ctx, 400, {
          status: 400,
          code: "MISSING_FIELD",
          message: "actor, object and message.text are required",
        });
      const id = shareIds.next();
      recordPosted({
        id,
        service: S,
        network: "linkedin",
        accountId: b.actor,
        text,
        mediaIds: [],
        url: `https://www.linkedin.com/feed/update/${target}/`,
        extra: { replyTo: target },
      });
      send(ctx, 201, { id, object: target }, { "x-restli-id": id });
    },
  ],
  [
    "GET",
    /^\/rest\/socialActions\/(.+)$/,
    (ctx, m) => {
      rest(ctx);
      const id = decodeURIComponent(m[1]!);
      send(ctx, 200, {
        target: id,
        likesSummary: {
          totalLikes: seeded(id + "l", 50),
          aggregatedTotalLikes: seeded(id + "l", 50),
          likedByCurrentUser: false,
        },
        commentsSummary: {
          totalFirstLevelComments: seeded(id + "c", 9),
          aggregatedTotalComments: seeded(id + "c", 9),
          commentsState: "OPEN",
        },
      });
    },
  ],
]);

function view(p: Post) {
  return {
    id: p.id,
    author: p.author,
    commentary: p.commentary,
    lifecycleState: p.lifecycleState,
    visibility: p.visibility,
    distribution: p.distribution,
    ...(p.content ? { content: p.content } : {}),
    publishedAt: p.createdAt,
    createdAt: p.createdAt,
    lastModifiedAt: p.createdAt,
    isReshareDisabledByAuthor: false,
  };
}

export const linkedinAuth = defineRoutes(S, [
  [
    "GET",
    /^\/oauth\/v2\/authorization$/,
    (ctx) => {
      consentRedirect(ctx, {
        service: S,
        required: ["response_type", "client_id", "redirect_uri"],
        denied: { error: "user_cancelled_authorize", description: "The user cancelled the authorization" },
        refuse: (q) => {
          const asked = (q.get("scope") ?? "").split(/[ ,]+/).filter(Boolean);
          if (APP_SCOPES.some((granted) => asked.every((s) => granted.includes(s)))) return null;
          return {
            error: "unauthorized_scope_error",
            description: "One or more scopes are not authorized for your application",
          };
        },
      });
    },
  ],
]);
