import { createHash, randomBytes } from "node:crypto";
import type { NetworkId } from "../media-limits";
import type { LinkedInApp } from "../setup-shapes";
import type { NetworkSettings } from "./config";
import { basicAuth, bearer, callNetwork, expiresAtFrom, secretsOf, type Body } from "./http";
import {
  NetworkCallError,
  type Credentials,
  type Provider,
  type ProviderContext,
  type Target,
} from "./types";

export const pkcePair = () => {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

const query = (params: Record<string, string | undefined>) =>
  new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][],
  ).toString();

const scopesFrom = (value: unknown): string[] | null =>
  typeof value === "string" && value.trim() ? value.split(/[ ,]+/).filter(Boolean) : null;

const call = <T = Body>(
  ctx: ProviderContext,
  label: string,
  url: string,
  options: Parameters<typeof callNetwork>[3] = {},
) =>
  callNetwork<T>(ctx.fetch, label, url, {
    ...options,
    secrets: [...(options.secrets ?? []), ctx.settings.clientSecret],
  });

function missingTokenError(label: string): never {
  throw new NetworkCallError(`${label} did not return an access token`, 502, false);
}

// X: OAuth 2.0 authorization code with PKCE. Docs: docs.x.com authorization-code.
const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "media.write", "offline.access"];
const xClientAuth = (ctx: ProviderContext) => ({
  authorization: basicAuth(ctx.settings.clientId, ctx.settings.clientSecret),
});
function xTokens(ctx: ProviderContext, body: Body, previous?: Credentials): Credentials {
  if (!body?.access_token) missingTokenError("X");
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? previous?.refreshToken,
    expiresAt: expiresAtFrom(ctx.now(), body.expires_in),
  };
}
const x: Provider = {
  id: "x",
  requiredScopes: () => X_SCOPES,
  usesPkce: true,
  refreshWindowSeconds: 30 * 60,
  authorizeUrl: (ctx, { state, challenge }) =>
    `${ctx.settings.authUrl}/i/oauth2/authorize?${query({
      response_type: "code",
      client_id: ctx.settings.clientId,
      redirect_uri: ctx.redirectUri,
      scope: X_SCOPES.join(" "),
      state,
      code_challenge: challenge ?? undefined,
      code_challenge_method: "S256",
    })}`,
  async exchange(ctx, { code, verifier }) {
    const body = await call(ctx, "X", `${ctx.settings.apiUrl}/2/oauth2/token`, {
      headers: xClientAuth(ctx),
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: ctx.redirectUri,
        code_verifier: verifier ?? "",
        client_id: ctx.settings.clientId,
      },
      secrets: [code, verifier ?? undefined],
    });
    return { credentials: xTokens(ctx, body), grantedScopes: scopesFrom(body.scope) };
  },
  async discover(ctx, grant) {
    const me = await call(ctx, "X", `${ctx.settings.apiUrl}/2/users/me?user.fields=profile_image_url`, {
      headers: bearer(grant.credentials.accessToken),
      secrets: secretsOf(grant.credentials),
    });
    const u = me?.data;
    if (!u?.id) throw new NetworkCallError("X did not say which account signed in", 502, false);
    return [
      {
        externalId: String(u.id),
        kind: "profile",
        name: String(u.name ?? u.username),
        handle: u.username ? `@${u.username}` : null,
        pictureUrl: u.profile_image_url ?? null,
        scopes: grant.grantedScopes ?? X_SCOPES,
        credentials: grant.credentials,
      },
    ];
  },
  async refresh(ctx, credentials) {
    if (!credentials.refreshToken) throw new NetworkCallError("X gave no refresh token", 400, true);
    const body = await call(ctx, "X", `${ctx.settings.apiUrl}/2/oauth2/token`, {
      headers: xClientAuth(ctx),
      form: {
        grant_type: "refresh_token",
        refresh_token: credentials.refreshToken,
        client_id: ctx.settings.clientId,
      },
      secrets: secretsOf(credentials),
    });
    return xTokens(ctx, body, credentials);
  },
  async check(ctx, credentials) {
    await call(ctx, "X", `${ctx.settings.apiUrl}/2/users/me`, {
      headers: bearer(credentials.accessToken),
      secrets: secretsOf(credentials),
    });
  },
  async revoke(ctx, credentials) {
    // Both tokens, so the access token stops working at once rather than at its expiry.
    const tokens: [string, string][] = [["access_token", credentials.accessToken]];
    if (credentials.refreshToken) tokens.push(["refresh_token", credentials.refreshToken]);
    for (const [hint, token] of tokens) {
      await call(ctx, "X", `${ctx.settings.apiUrl}/2/oauth2/revoke`, {
        headers: xClientAuth(ctx),
        form: { token, token_type_hint: hint, client_id: ctx.settings.clientId },
        secrets: secretsOf(credentials),
      });
    }
    return "revoked";
  },
};

// LinkedIn: 3-legged authorization code. Docs: learn.microsoft.com linkedin authorization-code-flow.
const LINKEDIN_PAGE_SCOPES = [
  "r_basicprofile",
  "w_member_social",
  "r_organization_social",
  "w_organization_social",
  "rw_organization_admin",
];
/**
 * LinkedIn refuses the whole sign-in when one permission is not among the app's products, and a new app with the
 * Community Management API cannot have the sign-in product. So each kind of app is asked only for what it has.
 */
const LINKEDIN_APPS: Record<LinkedInApp, { scopes: string[]; required: string[] }> = {
  profile: {
    scopes: ["openid", "profile", "w_member_social"],
    required: ["openid", "w_member_social"],
  },
  pages: { scopes: LINKEDIN_PAGE_SCOPES, required: LINKEDIN_PAGE_SCOPES },
};
const linkedinHeaders = (ctx: ProviderContext, token: string) => ({
  ...bearer(token),
  "linkedin-version": ctx.settings.linkedinVersion,
  "x-restli-protocol-version": "2.0.0",
});
function linkedinTokens(ctx: ProviderContext, body: Body, previous?: Credentials): Credentials {
  if (!body?.access_token) missingTokenError("LinkedIn");
  return {
    accessToken: body.access_token,
    // Refresh tokens are only given to approved partner apps; without one the member signs in again after 60 days.
    refreshToken: body.refresh_token ?? previous?.refreshToken,
    expiresAt: expiresAtFrom(ctx.now(), body.expires_in),
    linkedinAccess: previous ? previous.linkedinAccess : ctx.settings.linkedinAccess,
  };
}
/** Who the token belongs to. The two kinds of app have different permissions for this, and different addresses. */
async function linkedinMember(
  ctx: ProviderContext,
  credentials: Credentials,
): Promise<{ id: string; name: string; pictureUrl: string | null } | null> {
  const pages = credentials.linkedinAccess === "pages";
  const me = await call(ctx, "LinkedIn", `${ctx.settings.apiUrl}${pages ? "/v2/me" : "/v2/userinfo"}`, {
    headers: bearer(credentials.accessToken),
    secrets: secretsOf(credentials),
  });
  const id = pages ? me?.id : me?.sub;
  if (!id) return null;
  const name = pages ? [me.localizedFirstName, me.localizedLastName].filter(Boolean).join(" ") : me.name;
  return { id: String(id), name: String(name || "LinkedIn member"), pictureUrl: me.picture ?? null };
}
const linkedin: Provider = {
  id: "linkedin",
  requiredScopes: (settings) => LINKEDIN_APPS[settings.linkedinAccess].required,
  usesPkce: false,
  refreshWindowSeconds: 24 * 3600,
  authorizeUrl: (ctx, { state }) =>
    `${ctx.settings.authUrl}/oauth/v2/authorization?${query({
      response_type: "code",
      client_id: ctx.settings.clientId,
      redirect_uri: ctx.redirectUri,
      state,
      scope: LINKEDIN_APPS[ctx.settings.linkedinAccess].scopes.join(" "),
    })}`,
  async exchange(ctx, { code }) {
    const body = await call(ctx, "LinkedIn", `${ctx.settings.authUrl}/oauth/v2/accessToken`, {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: ctx.redirectUri,
        client_id: ctx.settings.clientId,
        client_secret: ctx.settings.clientSecret,
      },
      secrets: [code],
    });
    return { credentials: linkedinTokens(ctx, body), grantedScopes: scopesFrom(body.scope) };
  },
  async discover(ctx, grant) {
    const token = grant.credentials.accessToken;
    const secrets = secretsOf(grant.credentials);
    const me = await linkedinMember(ctx, grant.credentials);
    if (!me) throw new NetworkCallError("LinkedIn did not say which member signed in", 502, false);
    const scopes = grant.grantedScopes ?? LINKEDIN_APPS[ctx.settings.linkedinAccess].scopes;
    const targets: Target[] = [
      {
        externalId: `urn:li:person:${me.id}`,
        kind: "profile",
        name: me.name,
        handle: null,
        pictureUrl: me.pictureUrl,
        scopes,
        credentials: grant.credentials,
      },
    ];
    if (grant.credentials.linkedinAccess !== "pages") return targets;
    // Company pages the member administers. A member without page rights just gets the profile.
    try {
      const acl = await call(
        ctx,
        "LinkedIn",
        `${ctx.settings.apiUrl}/rest/organizationAcls?${query({ q: "roleAssignee", role: "ADMINISTRATOR", state: "APPROVED" })}`,
        { headers: linkedinHeaders(ctx, token), secrets },
      );
      for (const element of acl?.elements ?? []) {
        const urn = String(element.organization ?? "");
        const id = /^urn:li:organization:(\d+)$/.exec(urn)?.[1];
        if (!id) continue;
        const org = await call(ctx, "LinkedIn", `${ctx.settings.apiUrl}/rest/organizations/${id}`, {
          headers: linkedinHeaders(ctx, token),
          secrets,
        }).catch(() => null);
        targets.push({
          externalId: urn,
          kind: "company_page",
          name: String(org?.localizedName ?? `Company page ${id}`),
          handle: org?.vanityName ? String(org.vanityName) : null,
          pictureUrl: null,
          scopes,
          credentials: grant.credentials,
        });
      }
    } catch (error) {
      if (!(error instanceof NetworkCallError) || error.revoked) throw error;
    }
    return targets;
  },
  async refresh(ctx, credentials) {
    if (!credentials.refreshToken) throw new NetworkCallError("LinkedIn gave no refresh token", 400, true);
    const body = await call(ctx, "LinkedIn", `${ctx.settings.authUrl}/oauth/v2/accessToken`, {
      form: {
        grant_type: "refresh_token",
        refresh_token: credentials.refreshToken,
        client_id: ctx.settings.clientId,
        client_secret: ctx.settings.clientSecret,
      },
      secrets: secretsOf(credentials),
    });
    return linkedinTokens(ctx, body, credentials);
  },
  async check(ctx, credentials) {
    await linkedinMember(ctx, credentials);
  },
  async revoke(ctx, credentials) {
    for (const token of [credentials.accessToken, credentials.refreshToken]) {
      if (!token) continue;
      await call(ctx, "LinkedIn", `${ctx.settings.authUrl}/oauth/v2/revoke`, {
        form: { token, client_id: ctx.settings.clientId, client_secret: ctx.settings.clientSecret },
        secrets: secretsOf(credentials),
      });
    }
    return "revoked";
  },
};

// Bluesky: handle and app password (AT Protocol createSession). No browser redirect.
export const BLUESKY_SESSION_SECONDS = 2 * 3600;
function blueskyCredentials(ctx: ProviderContext, body: Body, appPassword: string): Credentials {
  if (!body?.accessJwt || !body?.refreshJwt) missingTokenError("Bluesky");
  return {
    accessToken: body.accessJwt,
    refreshToken: body.refreshJwt,
    expiresAt: expiresAtFrom(ctx.now(), BLUESKY_SESSION_SECONDS),
    appPassword,
    did: body.did,
    handle: body.handle,
  };
}
export async function blueskySignIn(
  ctx: ProviderContext,
  handle: string,
  appPassword: string,
): Promise<Target> {
  let body;
  try {
    body = await call(ctx, "Bluesky", `${ctx.settings.apiUrl}/xrpc/com.atproto.server.createSession`, {
      json: { identifier: handle, password: appPassword },
      secrets: [appPassword],
    });
  } catch (error) {
    if (error instanceof NetworkCallError && (error.status === 401 || error.status === 400))
      throw new NetworkCallError("Bluesky did not accept that handle and app password", error.status, false);
    throw error;
  }
  const credentials = blueskyCredentials(ctx, body, appPassword);
  const profile = await call(
    ctx,
    "Bluesky",
    `${ctx.settings.apiUrl}/xrpc/app.bsky.actor.getProfile?${query({ actor: String(credentials.did) })}`,
    { headers: bearer(credentials.accessToken), secrets: secretsOf(credentials) },
  ).catch(() => null);
  return {
    externalId: String(credentials.did),
    kind: "account",
    name: String(profile?.displayName || credentials.handle),
    handle: credentials.handle ? `@${credentials.handle}` : null,
    pictureUrl: profile?.avatar ?? null,
    scopes: ["app password"],
    credentials,
  };
}
const bluesky: Provider = {
  id: "bluesky",
  requiredScopes: () => [],
  usesPkce: false,
  refreshWindowSeconds: 20 * 60,
  authorizeUrl: () => {
    throw new Error("Bluesky has no browser sign-in; use an app password");
  },
  exchange: async () => {
    throw new Error("Bluesky has no browser sign-in; use an app password");
  },
  discover: async () => [],
  async refresh(ctx, credentials) {
    try {
      const body = await call(
        ctx,
        "Bluesky",
        `${ctx.settings.apiUrl}/xrpc/com.atproto.server.refreshSession`,
        { method: "POST", headers: bearer(credentials.refreshToken ?? ""), secrets: secretsOf(credentials) },
      );
      return {
        ...blueskyCredentials(ctx, body, credentials.appPassword ?? ""),
        appPassword: credentials.appPassword,
      };
    } catch (error) {
      // A lost refresh session is replaced by signing in again with the stored app password.
      if (!(error instanceof NetworkCallError) || !credentials.appPassword || error.status === 0) throw error;
      const body = await call(
        ctx,
        "Bluesky",
        `${ctx.settings.apiUrl}/xrpc/com.atproto.server.createSession`,
        {
          json: { identifier: credentials.did ?? credentials.handle, password: credentials.appPassword },
          secrets: secretsOf(credentials),
        },
      );
      return blueskyCredentials(ctx, body, credentials.appPassword);
    }
  },
  async check(ctx, credentials) {
    await call(
      ctx,
      "Bluesky",
      `${ctx.settings.apiUrl}/xrpc/app.bsky.actor.getProfile?${query({ actor: credentials.did ?? credentials.handle })}`,
      { headers: bearer(credentials.accessToken), secrets: secretsOf(credentials) },
    );
  },
  async revoke(ctx, credentials) {
    await call(ctx, "Bluesky", `${ctx.settings.apiUrl}/xrpc/com.atproto.server.deleteSession`, {
      method: "POST",
      headers: bearer(credentials.refreshToken ?? credentials.accessToken),
      secrets: secretsOf(credentials),
    });
    // The app password itself stays valid on Bluesky until the member deletes it there.
    return "revoked";
  },
};

// Facebook Pages and Instagram: Facebook Login for Business, long-lived user token, then Page tokens.
const FACEBOOK_SCOPES = ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"];
const INSTAGRAM_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
];
/** Asked for only where FIRST_COMMENT_NETWORKS names the network, because an app without them cannot connect at all. */
const COMMENT_SCOPES = {
  facebook: "pages_manage_engagement",
  instagram: "instagram_manage_comments",
  threads: "threads_manage_replies",
  youtube: "https://www.googleapis.com/auth/youtube.force-ssl",
} as const;
const withComments = (ctx: ProviderContext, id: keyof typeof COMMENT_SCOPES, scopes: string[]) =>
  ctx.settings.comments ? [...scopes, COMMENT_SCOPES[id]] : scopes;
const graph = (ctx: ProviderContext, path: string) =>
  `${ctx.settings.apiUrl}/${ctx.settings.graphVersion}${path}`;

function metaProvider(id: "facebook" | "instagram"): Provider {
  const scopes = id === "facebook" ? FACEBOOK_SCOPES : INSTAGRAM_SCOPES;
  return {
    id,
    requiredScopes: () => (id === "facebook" ? ["pages_manage_posts"] : ["instagram_content_publish"]),
    usesPkce: false,
    refreshWindowSeconds: 0,
    authorizeUrl: (ctx, { state }) =>
      `${ctx.settings.authUrl}/${ctx.settings.graphVersion}/dialog/oauth?${query({
        client_id: ctx.settings.clientId,
        redirect_uri: ctx.redirectUri,
        state,
        scope: withComments(ctx, id, scopes).join(","),
        response_type: "code",
      })}`,
    async exchange(ctx, { code }) {
      const short = await call(
        ctx,
        "Facebook",
        `${graph(ctx, "/oauth/access_token")}?${query({
          client_id: ctx.settings.clientId,
          client_secret: ctx.settings.clientSecret,
          redirect_uri: ctx.redirectUri,
          code,
        })}`,
        { secrets: [code] },
      );
      if (!short?.access_token) missingTokenError("Facebook");
      const long = await call(
        ctx,
        "Facebook",
        `${graph(ctx, "/oauth/access_token")}?${query({
          grant_type: "fb_exchange_token",
          client_id: ctx.settings.clientId,
          client_secret: ctx.settings.clientSecret,
          fb_exchange_token: short.access_token,
        })}`,
        { secrets: [short.access_token] },
      );
      if (!long?.access_token) missingTokenError("Facebook");
      return {
        credentials: { accessToken: long.access_token, expiresAt: expiresAtFrom(ctx.now(), long.expires_in) },
        grantedScopes: null,
      };
    },
    async discover(ctx, grant) {
      const userToken = grant.credentials.accessToken;
      const pages = await call(
        ctx,
        "Facebook",
        `${graph(ctx, "/me/accounts")}?${query({ fields: "id,name,access_token,picture{url}", limit: "100" })}`,
        { headers: bearer(userToken), secrets: [userToken] },
      );
      const out: Target[] = [];
      for (const page of pages?.data ?? []) {
        if (!page?.id || !page?.access_token) continue;
        const pageCredentials: Credentials = { accessToken: page.access_token, pageId: String(page.id) };
        const secrets = [userToken, page.access_token];
        if (id === "facebook") {
          out.push({
            externalId: String(page.id),
            kind: "page",
            name: String(page.name ?? `Page ${page.id}`),
            handle: null,
            pictureUrl: page.picture?.data?.url ?? null,
            scopes: withComments(ctx, id, scopes),
            credentials: pageCredentials,
          });
          continue;
        }
        const link = await call(
          ctx,
          "Instagram",
          `${graph(ctx, `/${page.id}`)}?fields=instagram_business_account`,
          {
            headers: bearer(page.access_token),
            secrets,
          },
        ).catch(() => null);
        const igId = link?.instagram_business_account?.id;
        if (!igId) continue;
        const ig = await call(
          ctx,
          "Instagram",
          `${graph(ctx, `/${igId}`)}?fields=username,name,profile_picture_url`,
          { headers: bearer(page.access_token), secrets },
        ).catch(() => null);
        out.push({
          externalId: String(igId),
          kind: "instagram",
          name: String(ig?.name ?? ig?.username ?? `Instagram ${igId}`),
          handle: ig?.username ? `@${ig.username}` : null,
          pictureUrl: ig?.profile_picture_url ?? null,
          scopes: withComments(ctx, id, scopes),
          credentials: pageCredentials,
        });
      }
      return out;
    },
    // Page tokens made from a long-lived user token do not expire; revocation is found by the check.
    refresh: null,
    async check(ctx, credentials) {
      await call(ctx, "Facebook", `${graph(ctx, "/me")}?fields=id`, {
        headers: bearer(credentials.accessToken),
        secrets: secretsOf(credentials),
      });
    },
    // The Studio holds only a Page token. Removing the app is done in Facebook's settings.
    revoke: async () => "unsupported",
  };
}

// Threads: authorization code, then a long-lived token (60 days) that is refreshed.
const THREADS_SCOPES = ["threads_basic", "threads_content_publish", "threads_manage_insights"];
const threads: Provider = {
  id: "threads",
  requiredScopes: () => ["threads_basic", "threads_content_publish"],
  usesPkce: false,
  refreshWindowSeconds: 7 * 24 * 3600,
  authorizeUrl: (ctx, { state }) =>
    `${ctx.settings.authUrl}/oauth/authorize?${query({
      client_id: ctx.settings.clientId,
      redirect_uri: ctx.redirectUri,
      scope: withComments(ctx, "threads", THREADS_SCOPES).join(","),
      response_type: "code",
      state,
    })}`,
  async exchange(ctx, { code }) {
    const short = await call(ctx, "Threads", `${ctx.settings.apiUrl}/oauth/access_token`, {
      form: {
        client_id: ctx.settings.clientId,
        client_secret: ctx.settings.clientSecret,
        grant_type: "authorization_code",
        redirect_uri: ctx.redirectUri,
        code,
      },
      secrets: [code],
    });
    if (!short?.access_token) missingTokenError("Threads");
    const long = await call(
      ctx,
      "Threads",
      `${ctx.settings.apiUrl}/access_token?${query({
        grant_type: "th_exchange_token",
        client_secret: ctx.settings.clientSecret,
        access_token: short.access_token,
      })}`,
      { secrets: [short.access_token] },
    );
    if (!long?.access_token) missingTokenError("Threads");
    return {
      credentials: { accessToken: long.access_token, expiresAt: expiresAtFrom(ctx.now(), long.expires_in) },
      grantedScopes: null,
      extra: (short.user_id ? { userId: String(short.user_id) } : {}) as Record<string, string>,
    };
  },
  async discover(ctx, grant) {
    const me = await call(
      ctx,
      "Threads",
      `${ctx.settings.apiUrl}/me?${query({ fields: "id,username,name,threads_profile_picture_url" })}`,
      { headers: bearer(grant.credentials.accessToken), secrets: secretsOf(grant.credentials) },
    );
    const idValue = me?.id ?? grant.extra?.userId;
    if (!idValue) throw new NetworkCallError("Threads did not say which account signed in", 502, false);
    return [
      {
        externalId: String(idValue),
        kind: "profile",
        name: String(me?.name ?? me?.username ?? "Threads account"),
        handle: me?.username ? `@${me.username}` : null,
        pictureUrl: me?.threads_profile_picture_url ?? null,
        scopes: withComments(ctx, "threads", THREADS_SCOPES),
        credentials: grant.credentials,
      },
    ];
  },
  async refresh(ctx, credentials) {
    const body = await call(
      ctx,
      "Threads",
      `${ctx.settings.apiUrl}/refresh_access_token?${query({
        grant_type: "th_refresh_token",
        access_token: credentials.accessToken,
      })}`,
      { secrets: secretsOf(credentials) },
    );
    if (!body?.access_token) missingTokenError("Threads");
    return { accessToken: body.access_token, expiresAt: expiresAtFrom(ctx.now(), body.expires_in) };
  },
  async check(ctx, credentials) {
    await call(ctx, "Threads", `${ctx.settings.apiUrl}/me?fields=id`, {
      headers: bearer(credentials.accessToken),
      secrets: secretsOf(credentials),
    });
  },
  // Threads has no token revocation call; the member removes the app in Threads settings.
  revoke: async () => "unsupported",
};

// YouTube: Google OAuth with offline access and PKCE.
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];
function googleTokens(ctx: ProviderContext, body: Body, previous?: Credentials): Credentials {
  if (!body?.access_token) missingTokenError("YouTube");
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? previous?.refreshToken,
    expiresAt: expiresAtFrom(ctx.now(), body.expires_in),
  };
}
const youtubeChannels = (ctx: ProviderContext, credentials: Credentials) =>
  call(
    ctx,
    "YouTube",
    `${ctx.settings.apiUrl}/youtube/v3/channels?${query({ part: "snippet", mine: "true" })}`,
    {
      headers: bearer(credentials.accessToken),
      secrets: secretsOf(credentials),
    },
  );
const youtube: Provider = {
  id: "youtube",
  requiredScopes: () => [YOUTUBE_SCOPES[0]!],
  usesPkce: true,
  refreshWindowSeconds: 10 * 60,
  authorizeUrl: (ctx, { state, challenge }) =>
    `${ctx.settings.authUrl}/o/oauth2/v2/auth?${query({
      client_id: ctx.settings.clientId,
      redirect_uri: ctx.redirectUri,
      response_type: "code",
      scope: withComments(ctx, "youtube", YOUTUBE_SCOPES).join(" "),
      state,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      code_challenge: challenge ?? undefined,
      code_challenge_method: "S256",
    })}`,
  async exchange(ctx, { code, verifier }) {
    const body = await call(ctx, "YouTube", `${ctx.settings.tokenUrl}/token`, {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: ctx.redirectUri,
        client_id: ctx.settings.clientId,
        client_secret: ctx.settings.clientSecret,
        code_verifier: verifier ?? "",
      },
      secrets: [code, verifier ?? undefined],
    });
    const credentials = googleTokens(ctx, body);
    if (!credentials.refreshToken)
      throw new NetworkCallError(
        "Google did not give offline access, so uploads could not continue after an hour",
        400,
        false,
      );
    return { credentials, grantedScopes: scopesFrom(body.scope) };
  },
  async discover(ctx, grant) {
    const list = await youtubeChannels(ctx, grant.credentials);
    return (list?.items ?? []).map((item: Body): Target => ({
      externalId: String(item.id),
      kind: "channel",
      name: String(item.snippet?.title ?? "YouTube channel"),
      handle: item.snippet?.customUrl ? String(item.snippet.customUrl) : null,
      pictureUrl: item.snippet?.thumbnails?.default?.url ?? null,
      scopes: grant.grantedScopes ?? YOUTUBE_SCOPES,
      credentials: grant.credentials,
    }));
  },
  async refresh(ctx, credentials) {
    if (!credentials.refreshToken) throw new NetworkCallError("Google gave no refresh token", 400, true);
    const body = await call(ctx, "YouTube", `${ctx.settings.tokenUrl}/token`, {
      form: {
        grant_type: "refresh_token",
        refresh_token: credentials.refreshToken,
        client_id: ctx.settings.clientId,
        client_secret: ctx.settings.clientSecret,
      },
      secrets: secretsOf(credentials),
    });
    return googleTokens(ctx, body, credentials);
  },
  async check(ctx, credentials) {
    await youtubeChannels(ctx, credentials);
  },
  async revoke(ctx, credentials) {
    for (const token of [credentials.accessToken, credentials.refreshToken]) {
      if (!token) continue;
      await call(ctx, "YouTube", `${ctx.settings.tokenUrl}/revoke`, {
        form: { token },
        secrets: secretsOf(credentials),
      });
    }
    return "revoked";
  },
};

export const PROVIDERS: Record<NetworkId, Provider> = {
  x,
  linkedin,
  bluesky,
  facebook: metaProvider("facebook"),
  instagram: metaProvider("instagram"),
  threads,
  youtube,
};

/** Permissions to publish and read metrics, as shown before redirecting. Plain language, one line each. */
const PERMISSION_LINES: Record<NetworkId, string[]> = {
  x: [
    "Post on your behalf",
    "Read your posts and their numbers",
    "Upload pictures and video",
    "Stay connected without asking again",
  ],
  linkedin: ["See your name and picture", "Post as you"],
  bluesky: ["Post and read your posts' numbers, with an app password you can delete on Bluesky any time"],
  facebook: [
    "See which Pages you manage",
    "Publish posts to those Pages",
    "Read Page insights and engagement",
  ],
  instagram: [
    "See which Pages and linked Instagram accounts you manage",
    "Publish to the Instagram account",
    "Read its insights",
  ],
  threads: ["Read your profile", "Publish threads", "Read thread insights"],
  youtube: ["Upload videos to your channel", "Read your channel and video statistics"],
};

/** What this Studio will ask for. LinkedIn asks for more when its app covers company pages. */
export const permissionLines = (settings: NetworkSettings): string[] =>
  settings.id === "linkedin" && settings.linkedinAccess === "pages"
    ? [
        "See your name",
        "Post as you and as company pages you administer",
        "See which company pages you administer",
        "Read the numbers of company page posts",
      ]
    : PERMISSION_LINES[settings.id];
