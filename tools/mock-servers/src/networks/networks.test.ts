import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startMockServer } from "../testing";
import { addFault, listPosted, resetAll } from "../state";
import { expireAccessTokens } from "../tokens";
import { coveredRoutes, uncoveredRoutes } from "../routes";

let mock: Awaited<ReturnType<typeof startMockServer>>;
let base: string;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  base = mock.url;
});
afterAll(() => mock.close());
beforeEach(() => resetAll());

interface Opts {
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  raw?: Buffer | string;
}
async function call(method: string, path: string, o: Opts = {}) {
  const headers: Record<string, string> = { ...o.headers };
  let body: string | Buffer | undefined;
  if (o.json !== undefined) {
    headers["content-type"] ??= "application/json";
    body = JSON.stringify(o.json);
  } else if (o.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(o.form).toString();
  } else if (o.raw !== undefined) body = o.raw as string;
  const res = await fetch(`${base}${path}`, { method, headers, body, redirect: "manual" });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  return { status: res.status, json, text, headers: res.headers };
}
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

/** Follows the mock consent page redirect and returns the code and state it sent back. */
async function consent(authorizeUrl: string) {
  const res = await call("GET", authorizeUrl);
  expect(res.status).toBe(302);
  const loc = new URL(res.headers.get("location")!);
  return {
    code: loc.searchParams.get("code")!,
    state: loc.searchParams.get("state"),
    error: loc.searchParams.get("error"),
    loc,
  };
}
const CB = "http://localhost:3000/api/oauth/callback";

describe("X", () => {
  const verifier = "v".repeat(50);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  async function connect(scope = "tweet.read tweet.write users.read offline.access media.write") {
    const q = new URLSearchParams({
      response_type: "code",
      client_id: "cid",
      redirect_uri: CB,
      state: "st1",
      scope,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const { code, state } = await consent(`/x-auth/i/oauth2/authorize?${q}`);
    expect(state).toBe("st1");
    const tok = await call("POST", "/x/2/oauth2/token", {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: CB,
        client_id: "cid",
        code_verifier: verifier,
      },
    });
    return tok;
  }

  it("OAuth 2.0 PKCE: code, token, refresh with rotation, revoke", async () => {
    const tok = await connect();
    expect(tok.status).toBe(200);
    expect(Object.keys(tok.json).sort()).toEqual([
      "access_token",
      "expires_in",
      "refresh_token",
      "scope",
      "token_type",
    ]);
    expect(tok.json.expires_in).toBe(7200);
    const again = await call("POST", "/x/2/oauth2/token", {
      form: { grant_type: "refresh_token", refresh_token: tok.json.refresh_token, client_id: "cid" },
    });
    expect(again.status).toBe(200);
    expect(again.json.access_token).not.toBe(tok.json.access_token);
    const old = await call("POST", "/x/2/oauth2/token", {
      form: { grant_type: "refresh_token", refresh_token: tok.json.refresh_token, client_id: "cid" },
    });
    expect(old.status).toBe(400);
    expect(old.json.error).toBe("invalid_request");
    const rev = await call("POST", "/x/2/oauth2/revoke", {
      form: { token: again.json.access_token, client_id: "cid" },
    });
    expect(rev.json).toEqual({ revoked: true });
    expect((await call("GET", "/x/2/users/me", { headers: auth(again.json.access_token) })).status).toBe(401);
  });

  it("refuses a wrong code verifier, a replayed code and a cancelled consent", async () => {
    const q = new URLSearchParams({
      response_type: "code",
      client_id: "cid",
      redirect_uri: CB,
      state: "s",
      scope: "tweet.read",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const { code } = await consent(`/x-auth/i/oauth2/authorize?${q}`);
    const bad = await call("POST", "/x/2/oauth2/token", {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: CB,
        client_id: "cid",
        code_verifier: "wrong",
      },
    });
    expect(bad.status).toBe(400);
    const cancelled = await consent(`/x-auth/i/oauth2/authorize?${q}&mock_outcome=denied`);
    expect(cancelled.error).toBe("access_denied");
    expect(cancelled.state).toBe("s");
  });

  it("returns the account with public metrics", async () => {
    const t = (await connect()).json.access_token;
    const me = await call("GET", "/x/2/users/me?user.fields=public_metrics", { headers: auth(t) });
    expect(me.json.data).toMatchObject({
      id: expect.any(String),
      name: expect.any(String),
      username: expect.any(String),
    });
    expect(Object.keys(me.json.data.public_metrics).sort()).toEqual([
      "followers_count",
      "following_count",
      "listed_count",
      "post_count",
    ]);
  });

  it("deletes a post and answers 404 for one that is gone", async () => {
    const t = (await connect()).json.access_token;
    const made = await call("POST", "/x/2/tweets", { headers: auth(t), json: { text: "to delete" } });
    const gone = await call("DELETE", `/x/2/tweets/${made.json.data.id}`, { headers: auth(t) });
    expect(gone.json.data.deleted).toBe(true);
    expect((await call("DELETE", `/x/2/tweets/${made.json.data.id}`, { headers: auth(t) })).status).toBe(404);
  });

  it("adds a reply to a post and refuses one to a post that does not exist", async () => {
    const t = (await connect()).json.access_token;
    const reply = (id: string) =>
      call("POST", "/x/2/tweets", {
        headers: auth(t),
        json: { text: "first comment", reply: { in_reply_to_tweet_id: id } },
      });
    const post = await call("POST", "/x/2/tweets", { headers: auth(t), json: { text: "the post" } });
    const made = await reply(post.json.data.id);
    expect(made.status).toBe(201);
    expect(listPosted({ network: "x" }).find((p) => p.id === made.json.data.id)).toMatchObject({
      text: "first comment",
      extra: { replyTo: post.json.data.id },
    });
    expect((await reply("999")).status).toBe(400);
  });

  it("uploads media in three steps and posts with it", async () => {
    const t = (await connect()).json.access_token;
    const init = await call("POST", "/x/2/media/upload/initialize", {
      headers: auth(t),
      json: { media_type: "image/png", total_bytes: 4, media_category: "tweet_image" },
    });
    expect(init.status).toBe(200);
    const id = init.json.data.id;
    expect(init.json.data).toHaveProperty("media_key");
    const app = await call("POST", `/x/2/media/upload/${id}/append`, {
      headers: auth(t),
      json: { segment_index: 0, media: Buffer.from([1, 2, 3, 4]).toString("base64") },
    });
    expect(app.status).toBe(200);
    const fin = await call("POST", `/x/2/media/upload/${id}/finalize`, { headers: auth(t) });
    expect(fin.json.data).toMatchObject({ id, size: 4 });
    const alt = await call("POST", "/x/2/media/metadata", {
      headers: auth(t),
      json: { id, metadata: { alt_text: { text: "A small picture" } } },
    });
    expect(alt.json.data.associated_metadata.alt_text.text).toBe("A small picture");
    const video = await call("POST", "/x/2/media/upload/initialize", {
      headers: auth(t),
      json: { media_type: "video/mp4", total_bytes: 10, media_category: "tweet_video" },
    });
    await call("POST", `/x/2/media/upload/${video.json.data.id}/append`, {
      headers: auth(t),
      json: { segment_index: 0, media: "AAAA" },
    });
    const vfin = await call("POST", `/x/2/media/upload/${video.json.data.id}/finalize`, { headers: auth(t) });
    expect(vfin.json.data.processing_info.state).toBe("pending");
    const status = await call("GET", `/x/2/media/upload?command=STATUS&media_id=${video.json.data.id}`, {
      headers: auth(t),
    });
    expect(status.json.data.processing_info.state).toBe("succeeded");
    const post = await call("POST", "/x/2/tweets", {
      headers: auth(t),
      json: { text: "hello with image", media: { media_ids: [id] } },
    });
    expect(post.status).toBe(201);
    expect(Object.keys(post.json.data).sort()).toEqual(["edit_history_post_ids", "id", "text"]);
    const posted = listPosted({ service: "x" });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ text: "hello with image", mediaIds: [id], network: "x" });
    const unknown = await call("POST", "/x/2/tweets", {
      headers: auth(t),
      json: { text: "x", media: { media_ids: ["999"] } },
    });
    expect(unknown.status).toBe(400);
  });

  it("posts once per Idempotency-Key, enforces 280 characters, lists recent and reports metrics", async () => {
    const t = (await connect()).json.access_token;
    const h = { ...auth(t), "idempotency-key": "key-1" };
    const a = await call("POST", "/x/2/tweets", { headers: h, json: { text: "one" } });
    const b = await call("POST", "/x/2/tweets", { headers: h, json: { text: "one" } });
    expect(b.json.data.id).toBe(a.json.data.id);
    expect(listPosted({ service: "x" })).toHaveLength(1);
    const long = await call("POST", "/x/2/tweets", { headers: auth(t), json: { text: "x".repeat(281) } });
    expect(long.status).toBe(400);
    expect(long.json.title).toBe("Invalid Request");
    const me = (await call("GET", "/x/2/users/me", { headers: auth(t) })).json.data.id;
    const recent = await call(
      "GET",
      `/x/2/users/${me}/tweets?max_results=10&start_time=2020-01-01T00:00:00Z`,
      { headers: auth(t) },
    );
    expect(recent.json.data[0]).toMatchObject({ id: a.json.data.id, text: "one" });
    expect(recent.json.meta).toMatchObject({ result_count: 1, newest_id: a.json.data.id });
    const metrics = await call(
      "GET",
      `/x/2/tweets?ids=${a.json.data.id}&tweet.fields=public_metrics,non_public_metrics`,
      { headers: auth(t) },
    );
    expect(Object.keys(metrics.json.data[0].public_metrics).sort()).toEqual([
      "bookmark_count",
      "impression_count",
      "like_count",
      "quote_count",
      "reply_count",
      "retweet_count",
    ]);
    expect(metrics.json.data[0].non_public_metrics).toHaveProperty("url_link_clicks");
  });

  it("refuses a token missing tweet.write", async () => {
    const t = (await connect("tweet.read users.read")).json.access_token;
    const r = await call("POST", "/x/2/tweets", { headers: auth(t), json: { text: "no" } });
    expect(r.status).toBe(403);
  });

  it("answers 401 for an expired token", async () => {
    const t = (await connect()).json.access_token;
    expireAccessTokens("x");
    const r = await call("POST", "/x/2/tweets", { headers: auth(t), json: { text: "late" } });
    expect(r).toMatchObject({ status: 401, json: { title: "Unauthorized", status: 401 } });
  });
});

describe("LinkedIn", () => {
  // What the Community Management API grants. Such an app has no other product, so no `openid`.
  const PAGES =
    "r_basicprofile w_member_social r_organization_social w_organization_social rw_organization_admin";
  // What Sign In with LinkedIn and Share on LinkedIn grant.
  const PROFILE = "openid profile w_member_social";
  async function connect(scope = PAGES) {
    const q = new URLSearchParams({
      response_type: "code",
      client_id: "cid",
      redirect_uri: CB,
      state: "li1",
      scope,
    });
    const { code, state } = await consent(`/linkedin-auth/oauth/v2/authorization?${q}`);
    expect(state).toBe("li1");
    return call("POST", "/linkedin/oauth/v2/accessToken", {
      form: {
        grant_type: "authorization_code",
        code,
        client_id: "cid",
        client_secret: "sec",
        redirect_uri: CB,
      },
    });
  }
  const H = (t: string) => ({
    ...auth(t),
    "linkedin-version": "202601",
    "x-restli-protocol-version": "2.0.0",
  });

  it("OAuth: refresh token grant (partner apps) and revoke", async () => {
    const tok = await connect();
    const again = await call("POST", "/linkedin/oauth/v2/accessToken", {
      form: {
        grant_type: "refresh_token",
        refresh_token: tok.json.refresh_token,
        client_id: "cid",
        client_secret: "sec",
      },
    });
    expect(again.status).toBe(200);
    expect(again.json.access_token).not.toBe(tok.json.access_token);
    const rev = await call("POST", "/linkedin/oauth/v2/revoke", {
      form: { token: tok.json.refresh_token, client_id: "cid", client_secret: "sec" },
    });
    expect(rev.status).toBe(200);
    const dead = await call("POST", "/linkedin/oauth/v2/accessToken", {
      form: {
        grant_type: "refresh_token",
        refresh_token: tok.json.refresh_token,
        client_id: "cid",
        client_secret: "sec",
      },
    });
    expect(dead.status).toBe(400);
  });

  it("OAuth: token body, cancelled consent, bad client", async () => {
    const tok = await connect();
    expect(tok.status).toBe(200);
    expect(tok.json.expires_in).toBe(5184000);
    expect(tok.json).toHaveProperty("scope");
    expect(tok.json).toHaveProperty("refresh_token");
    const q = new URLSearchParams({
      response_type: "code",
      client_id: "cid",
      redirect_uri: CB,
      state: "z",
      scope: "w_member_social",
    });
    const denied = await consent(`/linkedin-auth/oauth/v2/authorization?${q}&mock_outcome=denied`);
    expect(denied.error).toBe("user_cancelled_authorize");
    const bad = await call("POST", "/linkedin/oauth/v2/accessToken", {
      form: {
        grant_type: "authorization_code",
        code: "nope",
        client_id: "c",
        client_secret: "s",
        redirect_uri: CB,
      },
    });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("invalid_request");
  });

  it("refuses permissions that no single app can have, with LinkedIn's own error", async () => {
    const ask = (scope: string) =>
      consent(
        `/linkedin-auth/oauth/v2/authorization?${new URLSearchParams({
          response_type: "code",
          client_id: "cid",
          redirect_uri: CB,
          state: "li2",
          scope,
        })}`,
      );
    // Sign-in and company-page permissions come from products that cannot share a new app.
    expect((await ask(`${PROFILE} w_organization_social`)).error).toBe("unauthorized_scope_error");
    // The Community Management API grants rw_organization_admin, never the read-only one.
    expect((await ask(`${PAGES} r_organization_admin`)).error).toBe("unauthorized_scope_error");
    expect((await ask(PROFILE)).error).toBeNull();
    expect((await ask(PAGES)).error).toBeNull();
  });

  it("each kind of app reads the member its own way, and only a pages app lists company pages", async () => {
    const profile = (await connect(PROFILE)).json.access_token;
    const pages = (await connect(PAGES)).json.access_token;
    const ACLS = "/linkedin/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED";
    expect((await call("GET", "/linkedin/v2/userinfo", { headers: auth(profile) })).json.sub).toBe(
      "mockperson01",
    );
    expect((await call("GET", "/linkedin/v2/me", { headers: auth(profile) })).status).toBe(403);
    expect((await call("GET", ACLS, { headers: H(profile) })).status).toBe(403);
    expect((await call("GET", "/linkedin/v2/me", { headers: auth(pages) })).json).toMatchObject({
      id: "mockperson01",
      localizedFirstName: "Studio",
      localizedLastName: "Mock",
    });
    expect((await call("GET", "/linkedin/v2/userinfo", { headers: auth(pages) })).status).toBe(403);
    expect((await call("GET", ACLS, { headers: H(pages) })).status).toBe(200);
  });

  it("lists the member and the company pages they administer", async () => {
    const t = (await connect()).json.access_token;
    const me = await call("GET", "/linkedin/v2/me", { headers: auth(t) });
    expect(me.json).toMatchObject({ id: expect.any(String), localizedFirstName: expect.any(String) });
    const acls = await call(
      "GET",
      "/linkedin/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED",
      { headers: H(t) },
    );
    expect(acls.json.elements[0]).toMatchObject({
      role: "ADMINISTRATOR",
      state: "APPROVED",
      roleAssignee: `urn:li:person:${me.json.id}`,
      organization: expect.stringMatching(/^urn:li:organization:\d+$/),
    });
    const org = acls.json.elements[0].organization.split(":").pop();
    const detail = await call("GET", `/linkedin/rest/organizations/${org}`, { headers: H(t) });
    expect(detail.json).toMatchObject({ id: Number(org), localizedName: expect.any(String) });
  });

  it("deletes a post by urn", async () => {
    const t = (await connect()).json.access_token;
    const author = `urn:li:person:${(await call("GET", "/linkedin/v2/me", { headers: auth(t) })).json.id}`;
    const made = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: { author, commentary: "to delete", visibility: "PUBLIC", lifecycleState: "PUBLISHED" },
    });
    const urn = encodeURIComponent(made.headers.get("x-restli-id")!);
    expect((await call("DELETE", `/linkedin/rest/posts/${urn}`, { headers: H(t) })).status).toBe(204);
    expect((await call("DELETE", `/linkedin/rest/posts/${urn}`, { headers: H(t) })).status).toBe(404);
  });

  it("comments on a post, and refuses an unknown post or a comment without text", async () => {
    const t = (await connect()).json.access_token;
    const actor = `urn:li:person:${(await call("GET", "/linkedin/v2/me", { headers: auth(t) })).json.id}`;
    const post = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: { author: actor, commentary: "the post", visibility: "PUBLIC", lifecycleState: "PUBLISHED" },
    });
    const urn = post.headers.get("x-restli-id")!;
    const comment = (object: string, json: object) =>
      call("POST", `/linkedin/rest/socialActions/${encodeURIComponent(object)}/comments`, {
        headers: H(t),
        json: { actor, object, ...json },
      });
    const made = await comment(urn, { message: { text: "first comment" } });
    expect(made.status).toBe(201);
    expect(made.headers.get("x-restli-id")).toBe(made.json.id);
    expect(listPosted({ network: "linkedin" }).find((p) => p.id === made.json.id)).toMatchObject({
      accountId: actor,
      text: "first comment",
      extra: { replyTo: urn },
    });
    expect((await comment(urn, {})).status).toBe(400);
    expect((await comment("urn:li:share:1", { message: { text: "x" } })).status).toBe(404);
  });

  it("uploads a video in 4 MiB parts, finalizes with the part ETags and reports PROCESSING then AVAILABLE", async () => {
    const t = (await connect()).json.access_token;
    const me = (await call("GET", "/linkedin/v2/me", { headers: auth(t) })).json.id;
    const init = await call("POST", "/linkedin/rest/videos?action=initializeUpload", {
      headers: H(t),
      json: { initializeUploadRequest: { owner: `urn:li:person:${me}`, fileSizeBytes: 5 * 1024 * 1024 } },
    });
    expect(init.status).toBe(200);
    const { video, uploadInstructions } = init.json.value;
    expect(uploadInstructions).toHaveLength(2);
    expect(uploadInstructions[0]).toMatchObject({ firstByte: 0, lastByte: 4194303 });
    const etags: string[] = [];
    for (const part of uploadInstructions) {
      const up = await call("PUT", new URL(part.uploadUrl).pathname + new URL(part.uploadUrl).search, {
        raw: Buffer.from([1]),
        headers: { "content-type": "application/octet-stream" },
      });
      expect(up.status).toBe(200);
      etags.push(up.headers.get("etag")!);
    }
    const bad = await call("POST", "/linkedin/rest/videos?action=finalizeUpload", {
      headers: H(t),
      json: { finalizeUploadRequest: { video, uploadToken: "", uploadedPartIds: ["wrong"] } },
    });
    expect(bad.status).toBe(400);
    const fin = await call("POST", "/linkedin/rest/videos?action=finalizeUpload", {
      headers: H(t),
      json: { finalizeUploadRequest: { video, uploadToken: "", uploadedPartIds: etags } },
    });
    expect(fin.status).toBe(200);
    const path = `/linkedin/rest/videos/${encodeURIComponent(video)}`;
    expect((await call("GET", path, { headers: H(t) })).json.status).toBe("PROCESSING");
    expect((await call("GET", path, { headers: H(t) })).json.status).toBe("AVAILABLE");
    const multi = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: {
        author: `urn:li:person:${me}`,
        commentary: "one image is not a multiImage",
        visibility: "PUBLIC",
        lifecycleState: "PUBLISHED",
        content: { multiImage: { images: [{ id: "urn:li:image:x" }] } },
      },
    });
    expect(multi.status).toBe(400);
  });

  it("uploads an image and creates a post, returning the id in x-restli-id", async () => {
    const t = (await connect()).json.access_token;
    const me = (await call("GET", "/linkedin/v2/me", { headers: auth(t) })).json.id;
    const author = `urn:li:person:${me}`;
    const init = await call("POST", "/linkedin/rest/images?action=initializeUpload", {
      headers: H(t),
      json: { initializeUploadRequest: { owner: author } },
    });
    expect(init.status).toBe(200);
    expect(init.json.value).toMatchObject({
      uploadUrl: expect.stringContaining("/linkedin/"),
      image: expect.stringMatching(/^urn:li:image:/),
      uploadUrlExpiresAt: expect.any(Number),
    });
    const urn = init.json.value.image;
    const upload = await call("PUT", new URL(init.json.value.uploadUrl).pathname, {
      raw: Buffer.from([1, 2, 3]),
      headers: { "content-type": "application/octet-stream" },
    });
    expect(upload.status).toBe(201);
    const img = await call("GET", `/linkedin/rest/images/${encodeURIComponent(urn)}`, { headers: H(t) });
    expect(img.json).toMatchObject({ id: urn, status: "AVAILABLE" });
    const post = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: {
        author,
        commentary: "New post #invizo",
        visibility: "PUBLIC",
        distribution: {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
        content: { media: { id: urn, altText: "alt" } },
      },
    });
    expect(post.status).toBe(201);
    expect(post.text).toBe("");
    const id = post.headers.get("x-restli-id")!;
    expect(id).toMatch(/^urn:li:share:\d+$/);
    expect(listPosted({ service: "linkedin" })[0]).toMatchObject({
      id,
      text: "New post #invizo",
      mediaIds: [urn],
      accountId: author,
    });
    const list = await call(
      "GET",
      `/linkedin/rest/posts?author=${encodeURIComponent(author)}&q=author&count=10&sortBy=CREATED`,
      { headers: H(t) },
    );
    expect(list.json.elements[0]).toMatchObject({
      id,
      author,
      commentary: "New post #invizo",
      lifecycleState: "PUBLISHED",
      visibility: "PUBLIC",
    });
    expect(list.json.paging).toMatchObject({ start: 0, count: 10 });
    const one = await call("GET", `/linkedin/rest/posts/${encodeURIComponent(id)}`, { headers: H(t) });
    expect(one.json.id).toBe(id);
  });

  it("validates version header, author and length", async () => {
    const t = (await connect()).json.access_token;
    const noVersion = await call("POST", "/linkedin/rest/posts", {
      headers: auth(t),
      json: { author: "urn:li:person:x", commentary: "a", visibility: "PUBLIC", lifecycleState: "PUBLISHED" },
    });
    expect(noVersion.status).toBe(400);
    const long = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: {
        author: "urn:li:person:x",
        commentary: "a".repeat(3001),
        visibility: "PUBLIC",
        lifecycleState: "PUBLISHED",
      },
    });
    expect(long.status).toBe(400);
    expect(long.json.code).toBe("FIELD_LENGTH_TOO_LONG");
    const badAuthor = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: { author: "nope", commentary: "a", visibility: "PUBLIC", lifecycleState: "PUBLISHED" },
    });
    expect(badAuthor.json.code).toBe("INVALID_URN_TYPE");
  });

  it("returns share statistics, follower count and social actions for a company page", async () => {
    const t = (await connect()).json.access_token;
    const me = (await call("GET", "/linkedin/v2/me", { headers: auth(t) })).json.id;
    const org = (
      await call("GET", "/linkedin/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED", {
        headers: H(t),
      })
    ).json.elements[0].organization;
    const post = await call("POST", "/linkedin/rest/posts", {
      headers: H(t),
      json: { author: org, commentary: "company news", visibility: "PUBLIC", lifecycleState: "PUBLISHED" },
    });
    const id = post.headers.get("x-restli-id")!;
    const stats = await call(
      "GET",
      `/linkedin/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(org)}&shares=List(${encodeURIComponent(id)})`,
      { headers: H(t) },
    );
    expect(stats.json.elements[0].totalShareStatistics).toHaveProperty("impressionCount");
    expect(Object.keys(stats.json.elements[0].totalShareStatistics).sort()).toEqual([
      "clickCount",
      "commentCount",
      "engagement",
      "impressionCount",
      "likeCount",
      "shareCount",
      "uniqueImpressionsCount",
    ]);
    const size = await call(
      "GET",
      `/linkedin/rest/networkSizes/${encodeURIComponent(org)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`,
      { headers: H(t) },
    );
    expect(size.json.firstDegreeSize).toEqual(expect.any(Number));
    const sa = await call("GET", `/linkedin/rest/socialActions/${encodeURIComponent(id)}`, { headers: H(t) });
    expect(sa.json).toMatchObject({
      likesSummary: { totalLikes: expect.any(Number) },
      commentsSummary: { totalFirstLevelComments: expect.any(Number) },
    });
    expect(me).toBeTruthy();
  });

  it("answers 401 for an expired token", async () => {
    const t = (await connect()).json.access_token;
    expireAccessTokens("linkedin");
    const r = await call("GET", "/linkedin/v2/me", { headers: auth(t) });
    expect(r.status).toBe(401);
    expect(r.json).toMatchObject({ status: 401, code: "EXPIRED_ACCESS_TOKEN" });
  });
});

describe("Bluesky", () => {
  async function session() {
    const r = await call("POST", "/bluesky/xrpc/com.atproto.server.createSession", {
      json: { identifier: "studio-mock.bsky.social", password: "mock-app-password" },
    });
    expect(r.status).toBe(200);
    return r.json;
  }

  it("deleteRecord removes the post", async () => {
    const s = await session();
    const make = await call("POST", "/bluesky/xrpc/com.atproto.repo.createRecord", {
      headers: auth(s.accessJwt),
      json: {
        repo: s.did,
        collection: "app.bsky.feed.post",
        rkey: "3kmockdelete01",
        record: { $type: "app.bsky.feed.post", text: "bye", createdAt: new Date().toISOString() },
      },
    });
    expect(make.status).toBe(200);
    const del = await call("POST", "/bluesky/xrpc/com.atproto.repo.deleteRecord", {
      headers: auth(s.accessJwt),
      json: { repo: s.did, collection: "app.bsky.feed.post", rkey: "3kmockdelete01" },
    });
    expect(del.status).toBe(200);
    const feed = await call("GET", `/bluesky/xrpc/app.bsky.feed.getAuthorFeed?actor=${s.did}`, {
      headers: auth(s.accessJwt),
    });
    expect(feed.json.feed).toEqual([]);
  });

  it("adds a reply that names its root and parent, and refuses an unknown one", async () => {
    const s = await session();
    const create = (record: object) =>
      call("POST", "/bluesky/xrpc/com.atproto.repo.createRecord", {
        headers: auth(s.accessJwt),
        json: {
          repo: s.did,
          collection: "app.bsky.feed.post",
          record: { $type: "app.bsky.feed.post", createdAt: new Date().toISOString(), ...record },
        },
      });
    const post = await create({ text: "the post" });
    const ref = { uri: post.json.uri, cid: post.json.cid };
    const made = await create({ text: "first comment", reply: { root: ref, parent: ref } });
    expect(made.status).toBe(200);
    expect(listPosted({ network: "bluesky" }).find((p) => p.text === "first comment")).toMatchObject({
      extra: { replyTo: ref.uri },
    });
    const wrong = { ...ref, cid: "other" };
    expect((await create({ text: "x", reply: { root: ref, parent: wrong } })).status).toBe(400);
  });

  it("refuses a second record under the same key and serves it back with getRecord", async () => {
    const s = await session();
    const make = () =>
      call("POST", "/bluesky/xrpc/com.atproto.repo.createRecord", {
        headers: auth(s.accessJwt),
        json: {
          repo: s.did,
          collection: "app.bsky.feed.post",
          rkey: "3kmockrecordaa",
          record: { $type: "app.bsky.feed.post", text: "once", createdAt: new Date().toISOString() },
        },
      });
    expect((await make()).status).toBe(200);
    const again = await make();
    expect(again.status).toBe(400);
    expect(again.json.message).toContain("already exists");
    const got = await call(
      "GET",
      `/bluesky/xrpc/com.atproto.repo.getRecord?repo=${s.did}&collection=app.bsky.feed.post&rkey=3kmockrecordaa`,
      { headers: auth(s.accessJwt) },
    );
    expect(got.json.value.text).toBe("once");
    const missing = await call(
      "GET",
      `/bluesky/xrpc/com.atproto.repo.getRecord?repo=${s.did}&collection=app.bsky.feed.post&rkey=nope`,
      { headers: auth(s.accessJwt) },
    );
    expect(missing.json.error).toBe("RecordNotFound");
  });
  it("createSession and refreshSession return the documented fields", async () => {
    const s = await session();
    expect(Object.keys(s).sort()).toEqual(
      expect.arrayContaining(["accessJwt", "did", "handle", "refreshJwt"]),
    );
    const r = await call("POST", "/bluesky/xrpc/com.atproto.server.refreshSession", {
      headers: auth(s.refreshJwt),
    });
    expect(r.status).toBe(200);
    expect(r.json.did).toBe(s.did);
    expect(r.json.accessJwt).not.toBe(s.accessJwt);
    const wrong = await call("POST", "/bluesky/xrpc/com.atproto.server.createSession", {
      json: { identifier: "studio-mock.bsky.social", password: "wrong-password" },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.json).toMatchObject({ error: "AuthenticationRequired" });
    const bad = await call("POST", "/bluesky/xrpc/com.atproto.server.refreshSession", {
      headers: auth("nope"),
    });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("InvalidToken");
  });

  it("uploads a blob, creates a post with a link facet and an image, reads it back", async () => {
    const s = await session();
    const blob = await call("POST", "/bluesky/xrpc/com.atproto.repo.uploadBlob", {
      headers: { ...auth(s.accessJwt), "content-type": "image/jpeg" },
      raw: Buffer.from([255, 216, 255, 1]),
    });
    expect(blob.json.blob).toMatchObject({
      $type: "blob",
      mimeType: "image/jpeg",
      size: 4,
      ref: { $link: expect.any(String) },
    });
    const text = "Read it: https://example.com/post";
    const record = {
      $type: "app.bsky.feed.post",
      text,
      createdAt: new Date().toISOString(),
      facets: [
        {
          index: { byteStart: 9, byteEnd: text.length },
          features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://example.com/post" }],
        },
      ],
      embed: { $type: "app.bsky.embed.images", images: [{ alt: "a", image: blob.json.blob }] },
    };
    const created = await call("POST", "/bluesky/xrpc/com.atproto.repo.createRecord", {
      headers: auth(s.accessJwt),
      json: { repo: s.did, collection: "app.bsky.feed.post", record },
    });
    expect(created.status).toBe(200);
    expect(created.json.uri).toMatch(new RegExp(`^at://${s.did}/app.bsky.feed.post/[a-z0-9]+$`));
    expect(created.json.cid).toEqual(expect.any(String));
    expect(created.json.validationStatus).toBe("valid");
    expect(listPosted({ service: "bluesky" })[0]).toMatchObject({ id: created.json.uri, text });
    const feed = await call("GET", `/bluesky/xrpc/app.bsky.feed.getAuthorFeed?actor=${s.did}&limit=10`, {
      headers: auth(s.accessJwt),
    });
    expect(feed.json.feed[0].post).toMatchObject({
      uri: created.json.uri,
      cid: created.json.cid,
      author: { did: s.did },
      likeCount: expect.any(Number),
    });
    expect(feed.json.feed[0].post.record.text).toBe(text);
    const posts = await call(
      "GET",
      `/bluesky/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(created.json.uri)}`,
      { headers: auth(s.accessJwt) },
    );
    expect(posts.json.posts[0].uri).toBe(created.json.uri);
    const profile = await call("GET", `/bluesky/xrpc/app.bsky.actor.getProfile?actor=${s.handle}`, {
      headers: auth(s.accessJwt),
    });
    expect(profile.json).toMatchObject({
      did: s.did,
      handle: s.handle,
      followersCount: expect.any(Number),
      postsCount: 1,
    });
  });

  it("counts graphemes, not bytes, against 300", async () => {
    const s = await session();
    const mk = (text: string) =>
      call("POST", "/bluesky/xrpc/com.atproto.repo.createRecord", {
        headers: auth(s.accessJwt),
        json: {
          repo: s.did,
          collection: "app.bsky.feed.post",
          record: { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString() },
        },
      });
    expect((await mk("👍🏽".repeat(300))).status).toBe(200);
    const over = await mk("a".repeat(301));
    expect(over.status).toBe(400);
    expect(over.json.error).toBe("InvalidRequest");
  });

  it("answers 400 ExpiredToken for an expired access token and deleteSession ends the session", async () => {
    const s = await session();
    expireAccessTokens("bluesky");
    const r = await call("GET", `/bluesky/xrpc/app.bsky.actor.getProfile?actor=${s.did}`, {
      headers: auth(s.accessJwt),
    });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe("ExpiredToken");
    const out = await call("POST", "/bluesky/xrpc/com.atproto.server.deleteSession", {
      headers: auth(s.refreshJwt),
    });
    expect(out.status).toBe(200);
    expect(
      (await call("POST", "/bluesky/xrpc/com.atproto.server.refreshSession", { headers: auth(s.refreshJwt) }))
        .status,
    ).toBe(400);
  });
});

describe("Facebook Pages and Instagram (Graph API)", () => {
  async function connect() {
    const q = new URLSearchParams({
      client_id: "app",
      redirect_uri: CB,
      state: "fb1",
      scope:
        "pages_manage_posts,pages_show_list,pages_read_engagement,instagram_basic,instagram_content_publish",
    });
    const { code, state } = await consent(`/meta-auth/v27.0/dialog/oauth?${q}`);
    expect(state).toBe("fb1");
    const short = await call(
      "GET",
      `/meta/v27.0/oauth/access_token?${new URLSearchParams({ client_id: "app", redirect_uri: CB, client_secret: "s", code })}`,
    );
    expect(Object.keys(short.json).sort()).toEqual(["access_token", "expires_in", "token_type"]);
    const long = await call(
      "GET",
      `/meta/v27.0/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: "app", client_secret: "s", fb_exchange_token: short.json.access_token })}`,
    );
    expect(long.json.expires_in).toBeGreaterThan(5_000_000);
    const accounts = await call("GET", "/meta/v27.0/me/accounts", { headers: auth(long.json.access_token) });
    expect(accounts.json.data[0]).toMatchObject({
      id: expect.any(String),
      name: expect.any(String),
      access_token: expect.any(String),
      tasks: expect.arrayContaining(["CREATE_CONTENT"]),
    });
    const byId = await call("GET", "/meta/v27.0/100000000000001/accounts", {
      headers: auth(long.json.access_token),
    });
    expect(byId.json.data[0].id).toBe(accounts.json.data[0].id);
    return {
      user: long.json.access_token as string,
      page: accounts.json.data[0].id as string,
      pageToken: accounts.json.data[0].access_token as string,
    };
  }
  const v = "/meta/v27.0";

  it("Facebook: a Page post can be deleted", async () => {
    const c = await connect();
    const feed = await call("POST", `${v}/${c.page}/feed`, {
      headers: auth(c.pageToken),
      json: { message: "to delete" },
    });
    expect((await call("DELETE", `${v}/${feed.json.id}`, { headers: auth(c.pageToken) })).json).toEqual({
      success: true,
    });
    expect((await call("DELETE", `${v}/${feed.json.id}`, { headers: auth(c.pageToken) })).status).toBe(400);
  });

  it("comments on a Page post with the Page token and on Instagram media", async () => {
    const c = await connect();
    const comment = (id: string, token: string, json: object) =>
      call("POST", `${v}/${id}/comments`, { headers: auth(token), json });
    const feed = await call("POST", `${v}/${c.page}/feed`, {
      headers: auth(c.pageToken),
      json: { message: "the post" },
    });
    const onPage = await comment(feed.json.id, c.pageToken, { message: "first comment" });
    expect(onPage.status).toBe(200);
    expect(listPosted({ network: "facebook" }).find((p) => p.id === onPage.json.id)).toMatchObject({
      text: "first comment",
      extra: { replyTo: feed.json.id },
    });
    expect((await comment(feed.json.id, c.user, { message: "x" })).json.error.code).toBe(200);
    expect((await comment(feed.json.id, c.pageToken, {})).status).toBe(400);
    expect((await comment("999", c.pageToken, { message: "x" })).status).toBe(400);

    const link = await call("GET", `${v}/${c.page}?fields=instagram_business_account`, {
      headers: auth(c.pageToken),
    });
    const ig = link.json.instagram_business_account.id;
    const container = await call("POST", `${v}/${ig}/media`, {
      headers: auth(c.pageToken),
      json: { image_url: "https://media.example.com/a.jpg", caption: "the post" },
    });
    const media = await call("POST", `${v}/${ig}/media_publish`, {
      headers: auth(c.pageToken),
      json: { creation_id: container.json.id },
    });
    const onMedia = await comment(media.json.id, c.user, { message: "first comment" });
    expect(onMedia.status).toBe(200);
    expect(listPosted({ network: "instagram" }).find((p) => p.id === onMedia.json.id)).toMatchObject({
      text: "first comment",
      extra: { replyTo: media.json.id },
    });
  });

  it("Facebook: multipart uploads, unpublished photos attached to one feed post, and the since filter", async () => {
    const c = await connect();
    const upload = async (fields: Record<string, string>) => {
      const form = new FormData();
      for (const [k, val] of Object.entries(fields)) form.set(k, val);
      form.set("source", new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }), "a.jpg");
      const res = await fetch(`${base}${v}/${c.page}/photos`, {
        method: "POST",
        headers: auth(c.pageToken),
        body: form,
      });
      return res.json() as Promise<{ id: string; post_id?: string }>;
    };
    const a = await upload({ published: "false", alt_text_custom: "alt" });
    const b = await upload({ published: "false" });
    expect(a.post_id).toBeUndefined();
    expect(listPosted({ network: "facebook" })).toHaveLength(0);
    const feed = await call("POST", `${v}/${c.page}/feed`, {
      headers: auth(c.pageToken),
      json: { message: "two", attached_media: [{ media_fbid: a.id }, { media_fbid: b.id }] },
    });
    expect(feed.status).toBe(200);
    expect(listPosted({ network: "facebook" })[0]!.mediaIds).toHaveLength(2);
    const bad = await call("POST", `${v}/${c.page}/feed`, {
      headers: auth(c.pageToken),
      json: { message: "x", attached_media: [{ media_fbid: "999" }] },
    });
    expect(bad.status).toBe(400);
    const later = Math.floor(Date.now() / 1000) + 60;
    const none = await call("GET", `${v}/${c.page}/published_posts?since=${later}`, {
      headers: auth(c.pageToken),
    });
    expect(none.json.data).toEqual([]);
  });

  it("Instagram: videos stay IN_PROGRESS for two polls, carousels need item containers, failed media ends in ERROR", async () => {
    const c = await connect();
    const ig = "300000000000001";
    const post = (json: Record<string, unknown>) =>
      call("POST", `${v}/${ig}/media`, { headers: auth(c.pageToken), json });
    const status = async (id: string) =>
      (await call("GET", `${v}/${id}?fields=status_code`, { headers: auth(c.pageToken) })).json.status_code;
    const reel = (await post({ media_type: "REELS", video_url: "https://media.example.com/a.mp4" })).json.id;
    expect([await status(reel), await status(reel), await status(reel)]).toEqual([
      "IN_PROGRESS",
      "IN_PROGRESS",
      "FINISHED",
    ]);
    const early = (await post({ media_type: "REELS", video_url: "https://media.example.com/b.mp4" })).json.id;
    const tooSoon = await call("POST", `${v}/${ig}/media_publish`, {
      headers: auth(c.pageToken),
      json: { creation_id: early },
    });
    expect(tooSoon.status).toBe(400);
    expect((await post({ media_type: "VIDEO", video_url: "https://media.example.com/a.mp4" })).status).toBe(
      400,
    );
    const one = (await post({ image_url: "https://media.example.com/1.jpg", is_carousel_item: true })).json
      .id;
    expect((await post({ media_type: "CAROUSEL", children: one })).status).toBe(400);
    const two = (await post({ image_url: "https://media.example.com/2.jpg", is_carousel_item: true })).json
      .id;
    const carousel = await post({ media_type: "CAROUSEL", children: `${one},${two}`, caption: "two" });
    expect(carousel.status).toBe(200);
    expect(await status(carousel.json.id)).toBe("FINISHED");
    const bad = (await post({ image_url: "https://media.example.com/mock-fail.jpg" })).json.id;
    expect(await status(bad)).toBe("ERROR");
  });

  it("Facebook: feed post, photo, list recent, followers and insights", async () => {
    const c = await connect();
    const feed = await call("POST", `${v}/${c.page}/feed`, {
      form: { message: "hello page", link: "https://example.com", access_token: c.pageToken },
    });
    expect(feed.status).toBe(200);
    expect(feed.json.id).toMatch(new RegExp(`^${c.page}_\\d+$`));
    const photo = await call("POST", `${v}/${c.page}/photos`, {
      headers: auth(c.pageToken),
      json: { url: "https://media.example.com/a.jpg", caption: "pic" },
    });
    expect(photo.json).toMatchObject({
      id: expect.any(String),
      post_id: expect.stringContaining(`${c.page}_`),
    });
    const video = await call("POST", `${v}/${c.page}/videos`, {
      headers: auth(c.pageToken),
      json: { file_url: "https://media.example.com/a.mp4", description: "vid" },
    });
    expect(video.json.id).toEqual(expect.any(String));
    expect(listPosted({ network: "facebook" }).map((p) => p.text)).toEqual(["hello page", "pic", "vid"]);
    const recent = await call(
      "GET",
      `${v}/${c.page}/published_posts?fields=id,message,created_time&limit=10`,
      { headers: auth(c.pageToken) },
    );
    expect(recent.json.data[0]).toMatchObject({ id: expect.any(String), created_time: expect.any(String) });
    expect(recent.json.data.length).toBe(3);
    const info = await call("GET", `${v}/${c.page}?fields=name,followers_count,fan_count`, {
      headers: auth(c.pageToken),
    });
    expect(info.json).toMatchObject({
      id: c.page,
      followers_count: expect.any(Number),
      fan_count: expect.any(Number),
    });
    const ins = await call(
      "GET",
      `${v}/${feed.json.id}/insights?metric=post_media_view,post_reactions_like_total`,
      { headers: auth(c.pageToken) },
    );
    expect(ins.json.data[0]).toMatchObject({
      name: "post_media_view",
      period: "lifetime",
      values: [{ value: expect.any(Number) }],
    });
    const pins = await call("GET", `${v}/${c.page}/insights?metric=page_media_view&period=day`, {
      headers: auth(c.pageToken),
    });
    expect(pins.json.data[0].name).toBe("page_media_view");
  });

  it("refuses posting to a Page with a user token (error 200) and an expired token (190)", async () => {
    const c = await connect();
    const r = await call("POST", `${v}/${c.page}/feed`, { form: { message: "x" }, headers: auth(c.user) });
    expect(r.status).toBe(403);
    expect(r.json.error).toMatchObject({ code: 200, type: "OAuthException", fbtrace_id: expect.any(String) });
    expireAccessTokens("meta");
    const e = await call("POST", `${v}/${c.page}/feed`, {
      form: { message: "x" },
      headers: auth(c.pageToken),
    });
    expect(e.status).toBe(401);
    expect(e.json.error).toMatchObject({ code: 190, error_subcode: 463 });
  });

  it("Instagram: container, status, publish, list, followers, insights, publishing limit", async () => {
    const c = await connect();
    const link = await call("GET", `${v}/${c.page}?fields=instagram_business_account`, {
      headers: auth(c.pageToken),
    });
    const ig = link.json.instagram_business_account.id;
    const noImage = await call("POST", `${v}/${ig}/media`, {
      headers: auth(c.pageToken),
      json: { caption: "x" },
    });
    expect(noImage.status).toBe(400);
    const container = await call("POST", `${v}/${ig}/media`, {
      headers: auth(c.pageToken),
      json: { image_url: "https://media.example.com/a.jpg", caption: "ig caption" },
    });
    expect(container.json.id).toEqual(expect.any(String));
    const st = await call("GET", `${v}/${container.json.id}?fields=status_code`, {
      headers: auth(c.pageToken),
    });
    expect(st.json).toMatchObject({ status_code: "FINISHED", id: container.json.id });
    const pub = await call("POST", `${v}/${ig}/media_publish`, {
      headers: auth(c.pageToken),
      json: { creation_id: container.json.id },
    });
    expect(pub.json.id).toEqual(expect.any(String));
    expect(listPosted({ network: "instagram" })[0]).toMatchObject({
      id: pub.json.id,
      text: "ig caption",
      accountId: ig,
    });
    const again = await call("POST", `${v}/${ig}/media_publish`, {
      headers: auth(c.pageToken),
      json: { creation_id: container.json.id },
    });
    expect(again.status).toBe(400);
    const media = await call("GET", `${v}/${ig}/media?fields=id,caption,timestamp,permalink`, {
      headers: auth(c.pageToken),
    });
    expect(media.json.data[0]).toMatchObject({
      id: pub.json.id,
      caption: "ig caption",
      permalink: expect.stringContaining("instagram.com"),
    });
    const prof = await call("GET", `${v}/${ig}?fields=username,followers_count`, {
      headers: auth(c.pageToken),
    });
    expect(prof.json).toMatchObject({
      id: ig,
      followers_count: expect.any(Number),
      username: expect.any(String),
    });
    const ins = await call("GET", `${v}/${pub.json.id}/insights?metric=views,reach,likes`, {
      headers: auth(c.pageToken),
    });
    expect(ins.json.data.map((d: any) => d.name)).toEqual(["views", "reach", "likes"]);
    const lim = await call("GET", `${v}/${ig}/content_publishing_limit`, { headers: auth(c.pageToken) });
    expect(lim.json.data[0]).toMatchObject({
      quota_usage: 1,
      config: { quota_total: 100, quota_duration: 86400 },
    });
  });
});

describe("Threads", () => {
  async function connect() {
    const q = new URLSearchParams({
      client_id: "app",
      redirect_uri: CB,
      response_type: "code",
      scope: "threads_basic,threads_content_publish,threads_manage_insights",
      state: "th1",
    });
    const { code, state } = await consent(`/threads-auth/oauth/authorize?${q}`);
    expect(state).toBe("th1");
    const short = await call("POST", "/threads/oauth/access_token", {
      form: {
        client_id: "app",
        client_secret: "s",
        code,
        grant_type: "authorization_code",
        redirect_uri: CB,
      },
    });
    expect(short.json).toMatchObject({ access_token: expect.any(String), user_id: expect.any(Number) });
    const long = await call(
      "GET",
      `/threads/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: "s", access_token: short.json.access_token })}`,
    );
    expect(long.json).toMatchObject({ token_type: "bearer", expires_in: 5184000 });
    return { token: long.json.access_token as string, user: String(short.json.user_id) };
  }
  const v = "/threads/v1.0";
  it("a published thread can be deleted", async () => {
    const { token, user } = await connect();
    const c = await call("POST", `${v}/${user}/threads`, {
      headers: auth(token),
      json: { media_type: "TEXT", text: "to delete" },
    });
    const p = await call("POST", `${v}/${user}/threads_publish`, {
      headers: auth(token),
      json: { creation_id: c.json.id },
    });
    expect((await call("DELETE", `${v}/${p.json.id}`, { headers: auth(token) })).json).toMatchObject({
      success: true,
      deleted_id: p.json.id,
    });
    expect((await call("DELETE", `${v}/${p.json.id}`, { headers: auth(token) })).status).toBe(400);
  });

  it("publishes a reply to a thread and refuses one to an unknown thread", async () => {
    const { token, user } = await connect();
    const container = (json: object) =>
      call("POST", `${v}/${user}/threads`, { headers: auth(token), json: { media_type: "TEXT", ...json } });
    const publish = async (json: object) =>
      call("POST", `${v}/${user}/threads_publish`, {
        headers: auth(token),
        json: { creation_id: (await container(json)).json.id },
      });
    const post = await publish({ text: "the post" });
    const made = await publish({ text: "first comment", reply_to_id: post.json.id });
    expect(made.status).toBe(200);
    expect(listPosted({ network: "threads" }).find((p) => p.id === made.json.id)).toMatchObject({
      text: "first comment",
      extra: { replyTo: post.json.id },
    });
    expect((await container({ text: "x", reply_to_id: "999" })).status).toBe(400);
  });

  it("videos stay IN_PROGRESS for two polls, carousels need item containers, link_attachment is TEXT only, failed media ends in ERROR", async () => {
    const { token, user } = await connect();
    const post = (json: Record<string, unknown>) =>
      call("POST", `${v}/${user}/threads`, { headers: auth(token), json });
    const status = async (id: string) =>
      (await call("GET", `${v}/${id}?fields=status`, { headers: auth(token) })).json.status;
    const video = (await post({ media_type: "VIDEO", video_url: "https://media.example.com/a.mp4" })).json.id;
    expect([await status(video), await status(video), await status(video)]).toEqual([
      "IN_PROGRESS",
      "IN_PROGRESS",
      "FINISHED",
    ]);
    const early = (await post({ media_type: "VIDEO", video_url: "https://media.example.com/b.mp4" })).json.id;
    const tooSoon = await call("POST", `${v}/${user}/threads_publish`, {
      headers: auth(token),
      json: { creation_id: early },
    });
    expect(tooSoon.status).toBe(400);
    const a = (
      await post({
        media_type: "IMAGE",
        image_url: "https://media.example.com/1.jpg",
        is_carousel_item: true,
      })
    ).json.id;
    expect((await post({ media_type: "CAROUSEL", children: a })).status).toBe(400);
    const b = (
      await post({
        media_type: "IMAGE",
        image_url: "https://media.example.com/2.jpg",
        is_carousel_item: true,
      })
    ).json.id;
    expect((await post({ media_type: "CAROUSEL", children: `${a},${b}`, text: "two" })).status).toBe(200);
    expect(
      (
        await post({
          media_type: "IMAGE",
          image_url: "https://media.example.com/3.jpg",
          link_attachment: "https://example.com",
        })
      ).status,
    ).toBe(400);
    expect(
      (await post({ media_type: "TEXT", text: "card", link_attachment: "https://example.com" })).status,
    ).toBe(200);
    const bad = (await post({ media_type: "IMAGE", image_url: "https://media.example.com/mock-fail.jpg" }))
      .json.id;
    expect(await status(bad)).toBe("ERROR");
  });

  it("container then publish, idempotent on creation_id, list, insights, followers, limit", async () => {
    const { token, user } = await connect();
    const me = await call("GET", `${v}/me?fields=id,username`, { headers: auth(token) });
    expect(me.json).toMatchObject({ id: user, username: expect.any(String) });
    const c = await call("POST", `${v}/${user}/threads`, {
      headers: auth(token),
      json: { media_type: "TEXT", text: "hello threads" },
    });
    expect(c.json.id).toEqual(expect.any(String));
    const st = await call("GET", `${v}/${c.json.id}?fields=status,error_message`, { headers: auth(token) });
    expect(st.json).toMatchObject({ status: "FINISHED", id: c.json.id });
    const p1 = await call("POST", `${v}/${user}/threads_publish`, {
      headers: auth(token),
      json: { creation_id: c.json.id },
    });
    const p2 = await call("POST", `${v}/${user}/threads_publish`, {
      headers: auth(token),
      json: { creation_id: c.json.id },
    });
    expect(p2.json.id).toBe(p1.json.id);
    expect(listPosted({ service: "threads" })).toHaveLength(1);
    const img = await call("POST", `${v}/${user}/threads`, {
      headers: auth(token),
      json: { media_type: "IMAGE", image_url: "https://media.example.com/a.jpg", text: "with picture" },
    });
    await call("POST", `${v}/${user}/threads_publish`, {
      headers: auth(token),
      json: { creation_id: img.json.id },
    });
    expect(listPosted({ service: "threads" })[1]!.mediaIds).toEqual(["https://media.example.com/a.jpg"]);
    const noImage = await call("POST", `${v}/${user}/threads`, {
      headers: auth(token),
      json: { media_type: "IMAGE", text: "x" },
    });
    expect(noImage.status).toBe(400);
    const list = await call(
      "GET",
      `${v}/${user}/threads?fields=id,text,permalink,timestamp,media_type,username`,
      { headers: auth(token) },
    );
    expect(list.json.data[0]).toMatchObject({
      id: expect.any(String),
      permalink: expect.stringContaining("threads"),
      timestamp: expect.any(String),
      media_type: expect.any(String),
    });
    expect(list.json.data).toHaveLength(2);
    const ins = await call(
      "GET",
      `${v}/${p1.json.id}/insights?metric=views,likes,replies,reposts,quotes,shares`,
      { headers: auth(token) },
    );
    expect(ins.json.data.map((d: any) => d.name)).toEqual([
      "views",
      "likes",
      "replies",
      "reposts",
      "quotes",
      "shares",
    ]);
    expect(ins.json.data[0]).toMatchObject({ period: "lifetime", values: [{ value: expect.any(Number) }] });
    const fol = await call("GET", `${v}/${user}/threads_insights?metric=followers_count`, {
      headers: auth(token),
    });
    expect(fol.json.data[0]).toMatchObject({
      name: "followers_count",
      total_value: { value: expect.any(Number) },
    });
    const lim = await call("GET", `${v}/${user}/threads_publishing_limit?fields=quota_usage,config`, {
      headers: auth(token),
    });
    expect(lim.json.data[0]).toMatchObject({ quota_usage: 2, config: { quota_total: 250 } });
    const ref = await call(
      "GET",
      `/threads/refresh_access_token?grant_type=th_refresh_token&access_token=${token}`,
    );
    expect(ref.json).toMatchObject({ token_type: "bearer", expires_in: 5184000 });
  });
  it("limits text to 500 characters and answers 401 for an expired token", async () => {
    const { token, user } = await connect();
    const long = await call("POST", `${v}/${user}/threads`, {
      headers: auth(token),
      json: { media_type: "TEXT", text: "a".repeat(501) },
    });
    expect(long.status).toBe(400);
    expect(long.json.error).toMatchObject({ type: "OAuthException", code: 100 });
    expireAccessTokens("threads");
    const e = await call("GET", `${v}/me`, { headers: auth(token) });
    expect(e.status).toBe(401);
    expect(e.json.error.code).toBe(190);
  });
});

describe("YouTube", () => {
  async function connect() {
    const q = new URLSearchParams({
      client_id: "app",
      redirect_uri: CB,
      response_type: "code",
      scope:
        "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
      access_type: "offline",
      prompt: "consent",
      state: "yt1",
    });
    const { code, state } = await consent(`/google-auth/o/oauth2/v2/auth?${q}`);
    expect(state).toBe("yt1");
    const tok = await call("POST", "/google/token", {
      form: {
        grant_type: "authorization_code",
        code,
        client_id: "app",
        client_secret: "s",
        redirect_uri: CB,
      },
    });
    expect(Object.keys(tok.json).sort()).toEqual([
      "access_token",
      "expires_in",
      "refresh_token",
      "scope",
      "token_type",
    ]);
    return tok.json;
  }
  it("refresh keeps the refresh token, a revoked one gives invalid_grant", async () => {
    const t = await connect();
    const r = await call("POST", "/google/token", {
      form: {
        grant_type: "refresh_token",
        refresh_token: t.refresh_token,
        client_id: "app",
        client_secret: "s",
      },
    });
    expect(Object.keys(r.json).sort()).toEqual(["access_token", "expires_in", "scope", "token_type"]);
    await call("POST", "/google/revoke", { form: { token: t.refresh_token } });
    const bad = await call("POST", "/google/token", {
      form: {
        grant_type: "refresh_token",
        refresh_token: t.refresh_token,
        client_id: "app",
        client_secret: "s",
      },
    });
    expect(bad.status).toBe(400);
    expect(bad.json).toMatchObject({ error: "invalid_grant", error_description: expect.any(String) });
  });
  it("resumable upload in two chunks, then lists uploads and statistics", async () => {
    const t = (await connect()).access_token;
    const ch = await call(
      "GET",
      "/youtube/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true",
      { headers: auth(t) },
    );
    const channel = ch.json.items[0];
    expect(channel).toMatchObject({
      kind: "youtube#channel",
      id: expect.any(String),
      snippet: { title: expect.any(String) },
      statistics: { subscriberCount: expect.any(String), hiddenSubscriberCount: false },
    });
    const uploads = channel.contentDetails.relatedPlaylists.uploads;
    const start = await call(
      "POST",
      "/youtube/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        headers: {
          ...auth(t),
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-length": "524288",
          "x-upload-content-type": "video/mp4",
        },
        json: {
          snippet: { title: "Release notes", description: "d", tags: ["a"], categoryId: "28" },
          status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
        },
      },
    );
    expect(start.status).toBe(200);
    const session = new URL(start.headers.get("location")!).pathname;
    const first = await call("PUT", session, {
      raw: Buffer.alloc(262144),
      headers: { "content-range": "bytes 0-262143/524288", "content-type": "video/mp4" },
    });
    expect(first.status).toBe(308);
    expect(first.headers.get("range")).toBe("bytes=0-262143");
    const probe = await call("PUT", session, { headers: { "content-range": "bytes */524288" } });
    expect(probe.status).toBe(308);
    const last = await call("PUT", session, {
      raw: Buffer.alloc(262144),
      headers: { "content-range": "bytes 262144-524287/524288", "content-type": "video/mp4" },
    });
    expect(last.status).toBe(201);
    expect(last.json).toMatchObject({
      kind: "youtube#video",
      id: expect.any(String),
      snippet: { title: "Release notes" },
      status: { privacyStatus: "unlisted" },
    });
    expect(listPosted({ service: "youtube" })[0]).toMatchObject({
      id: last.json.id,
      text: "Release notes",
      url: expect.stringContaining(last.json.id),
    });
    const pl = await call(
      "GET",
      `/youtube/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${uploads}&maxResults=10`,
      { headers: auth(t) },
    );
    expect(pl.json.items[0]).toMatchObject({
      kind: "youtube#playlistItem",
      snippet: { title: "Release notes", resourceId: { kind: "youtube#video", videoId: last.json.id } },
      contentDetails: { videoId: last.json.id },
    });
    const vids = await call("GET", `/youtube/youtube/v3/videos?part=statistics&id=${last.json.id}`, {
      headers: auth(t),
    });
    expect(vids.json.items[0].statistics).toMatchObject({
      viewCount: expect.any(String),
      likeCount: expect.any(String),
      commentCount: expect.any(String),
    });
    const comment = (videoId: string, textOriginal: string) =>
      call("POST", "/youtube/youtube/v3/commentThreads?part=snippet", {
        headers: auth(t),
        json: { snippet: { videoId, topLevelComment: { snippet: { textOriginal } } } },
      });
    const made = await comment(last.json.id, "first comment");
    expect(made.json).toMatchObject({ kind: "youtube#commentThread", id: expect.any(String) });
    expect(listPosted({ service: "youtube" }).find((p) => p.id === made.json.id)).toMatchObject({
      text: "first comment",
      extra: { replyTo: last.json.id },
    });
    expect((await comment(last.json.id, "")).status).toBe(400);
    expect((await comment(last.json.id, "x".repeat(10_001))).status).toBe(400);
    expect((await comment("unknown", "x")).status).toBe(404);
    const thumb = await call("POST", `/youtube/upload/youtube/v3/thumbnails/set?videoId=${last.json.id}`, {
      headers: { ...auth(t), "content-type": "image/png" },
      raw: Buffer.from([1, 2]),
    });
    expect(thumb.json.kind).toBe("youtube#thumbnailSetResponse");
    const del = await call("DELETE", `/youtube/youtube/v3/videos?id=${last.json.id}`, { headers: auth(t) });
    expect(del.status).toBe(204);
    expect(
      (await call("DELETE", `/youtube/youtube/v3/videos?id=${last.json.id}`, { headers: auth(t) })).status,
    ).toBe(404);
  });
  it("rejects an upload without a title and answers 401 for an expired token", async () => {
    const t = (await connect()).access_token;
    const bad = await call(
      "POST",
      "/youtube/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      { headers: { ...auth(t), "x-upload-content-length": "10" }, json: { snippet: {}, status: {} } },
    );
    expect(bad.status).toBe(400);
    expireAccessTokens("youtube");
    const e = await call("GET", "/youtube/youtube/v3/channels?part=snippet&mine=true", { headers: auth(t) });
    expect(e.status).toBe(401);
    expect(e.json.error.errors[0].reason).toBe("authError");
  });
});

describe("switchable errors, every network", () => {
  const targets: Array<{
    service: string;
    method: string;
    path: string;
    headers?: Record<string, string>;
    json?: unknown;
    code429: (j: any) => unknown;
    code401: (j: any) => unknown;
    dup: (j: any) => unknown;
  }> = [
    {
      service: "github",
      method: "GET",
      path: "/github/repos/example-org/example-store",
      code429: (j) => j.message,
      code401: (j) => j.message,
      dup: (j) => j.message,
    },
    {
      service: "x",
      method: "GET",
      path: "/x/2/users/me",
      code429: (j) => j.status,
      code401: (j) => j.title,
      dup: (j) => j.detail,
    },
    {
      service: "linkedin",
      method: "GET",
      path: "/linkedin/v2/userinfo",
      code429: (j) => j.code,
      code401: (j) => j.code,
      dup: (j) => j.code,
    },
    {
      service: "bluesky",
      method: "GET",
      path: "/bluesky/xrpc/app.bsky.actor.getProfile?actor=x",
      code429: (j) => j.error,
      code401: (j) => j.error,
      dup: (j) => j.error,
    },
    {
      service: "meta",
      method: "GET",
      path: "/meta/v27.0/me",
      code429: (j) => j.error.code,
      code401: (j) => j.error.code,
      dup: (j) => j.error.code,
    },
    {
      service: "threads",
      method: "GET",
      path: "/threads/v1.0/me",
      code429: (j) => j.error.code,
      code401: (j) => j.error.code,
      dup: (j) => j.error.code,
    },
    {
      service: "youtube",
      method: "GET",
      path: "/youtube/youtube/v3/channels?mine=true",
      code429: (j) => j.error.errors[0].reason,
      code401: (j) => j.error.errors[0].reason,
      dup: (j) => j.error.errors[0].reason,
    },
  ];
  for (const t of targets) {
    it(`${t.service}: 429 with Retry-After, 401, 503, duplicate, then back to normal`, async () => {
      addFault({ service: t.service, status: 429, retryAfterSeconds: 42 });
      const a = await call(t.method, t.path, { headers: { authorization: "Bearer x" } });
      expect(a.status).toBe(429);
      expect(a.headers.get("retry-after")).toBe("42");
      expect(t.code429(a.json)).toBeTruthy();
      addFault({ service: t.service, status: 401 });
      const b = await call(t.method, t.path);
      expect(b.status).toBe(401);
      expect(t.code401(b.json)).toBeTruthy();
      addFault({ service: t.service, status: 503 });
      expect((await call(t.method, t.path)).status).toBe(503);
      addFault({ service: t.service, status: 0, duplicate: true });
      const d = await call(t.method, t.path);
      expect(d.status).toBeGreaterThanOrEqual(400);
      expect(t.dup(d.json)).toBeTruthy();
      expect([200, 400, 401]).toContain((await call(t.method, t.path)).status); // faults are spent
    });
  }
  it("matches by method and path and counts down", async () => {
    addFault({ service: "x", status: 500, method: "POST", pathIncludes: "tweets", times: 2 });
    expect((await call("GET", "/x/2/users/me")).status).toBe(401); // not matched, normal answer
    expect((await call("POST", "/x/2/tweets", { json: { text: "a" } })).status).toBe(500);
    expect((await call("POST", "/x/2/tweets", { json: { text: "a" } })).status).toBe(500);
    expect((await call("POST", "/x/2/tweets", { json: { text: "a" } })).status).toBe(401);
  });
});

describe("every endpoint is covered by a self test", () => {
  it("has no registered route without a call in this file", () => {
    expect(uncoveredRoutes(["x", "linkedin", "bluesky", "meta", "threads", "youtube"])).toEqual([]);
    expect(coveredRoutes().length).toBeGreaterThan(60);
  });
});
