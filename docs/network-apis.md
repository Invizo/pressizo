# Network APIs the mock servers follow

Checked on 2026-12-21 against each network's official documentation. The mocks in `tools/mock-servers` answer with these shapes, so the adapters (groups 13 to 16) can be written against them. Where a page did not state a detail it is marked **best effort**: the mock uses the shape the network is known to use, and the live smoke test (`pnpm test:live`) is what confirms it.

Real hosts are never called in tests: `tools/test-setup/network-guard.ts` fails any request to them.

## Mock base URLs and env vars

| Env var                                 | Mock address (compose network)                             |
| --------------------------------------- | ---------------------------------------------------------- |
| `GITHUB_API_URL`                        | `http://mocks:4010/github`                                 |
| `GITHUB_WEB_URL`                        | `http://mocks:4010/github-web`                             |
| `X_API_URL`, `X_AUTH_URL`               | `http://mocks:4010/x`, `/x-auth`                           |
| `LINKEDIN_API_URL`, `LINKEDIN_AUTH_URL` | `/linkedin`, `/linkedin-auth`                              |
| `BLUESKY_SERVICE_URL`                   | `/bluesky`                                                 |
| `META_GRAPH_URL`, `META_AUTH_URL`       | `/meta`, `/meta-auth` (Facebook Pages and Instagram)       |
| `THREADS_API_URL`, `THREADS_AUTH_URL`   | `/threads`, `/threads-auth`                                |
| `YOUTUBE_API_URL`, `YOUTUBE_UPLOAD_URL` | `/youtube` (both)                                          |
| `GOOGLE_AUTH_URL`, `GOOGLE_TOKEN_URL`   | `/google-auth`, `/google`                                  |
| `MOCKS_URL`                             | `http://mocks:4010` (control endpoint lives at `/control`) |

Only `compose.test.yaml` uses these addresses. It sets `MOCK_PROVIDERS=1`; without it the Studio refuses to start when a provider address is local (localhost, a loopback address, or a name without a dot such as `mocks`), and with a public `APP_URL` it refuses even then. To run the app by hand against the mock, set the same variable. The mock "consent page" approves at once and redirects to `redirect_uri` with `code` and the caller's `state`. Add `mock_outcome=denied` to the authorize URL to simulate pressing Cancel (the network's own cancel error is returned).

Mock accounts (one per network): X `studio_mock`, LinkedIn member `mockperson01` with company page `urn:li:organization:5000001`, Bluesky `studio-mock.bsky.social` (any app password except `wrong-password`), Meta Page `200000000000001` with Instagram `300000000000001`, Threads user `400000000000001`, YouTube channel `UCmockchannel0000000001`.

## GitHub (REST, GitHub App)

Docs: https://docs.github.com/en/rest/apps/apps, /rest/git/refs, /rest/git/trees, /rest/git/blobs, /rest/git/commits, /rest/repos/contents, /rest/about-the-rest-api/api-versions, /webhooks/webhook-events-and-payloads, /webhooks/using-webhooks/validating-webhook-deliveries.

- API version header: `X-GitHub-Api-Version: 2026-03-10` (default without it is 2022-11-28).
- Installation token: `POST /app/installations/{id}/access_tokens` with an app JWT, answers 201 `{token, expires_at, permissions, repository_selection, repositories}`. Tokens may be stateless (`ghs_...`), so the length is not fixed.
- Update ref uses `PATCH /git/refs/heads/<branch>` with `{sha, force}`. A non fast forward is answered **422 "Update is not a fast forward"** (the docs list 409 and 422 but give no text: best effort; adapters should treat 422 and 409 as a conflict).
- Webhook headers `X-GitHub-Event`, `X-GitHub-Delivery`, `X-Hub-Signature-256: sha256=<hmac of raw body>`. Push payload sub-fields `commits[].added/removed/modified`, `repository.full_name`, `installation.id` are standard but not on the pages read: best effort.
- The mock repository is `example-org/example-store`, installation id `1001`, branch `main`, shaped like the site (registry, four app configs with `name`, empty blog folders with `.gitkeep`). Object ids are real SHA-1 values.

## X (API v2)

Docs: https://docs.x.com/x-api/posts/creation-of-a-post, /x-api/media/quickstart/media-upload-chunked, /resources/fundamentals/authentication/oauth-2-0/authorization-code, /x-api/fundamentals/rate-limits, /x-api/fundamentals/metrics, /x-api/users/get-my-user, /x-api/users/get-posts.

- Authorize `https://x.com/i/oauth2/authorize` (PKCE S256), token `https://api.x.com/2/oauth2/token`, access token 2 hours, refresh token rotates. Token response field names are RFC 6749 names: documentation page for the code exchange body was not available (best effort).
- `POST /2/tweets` answers 201 `{data:{id,text,edit_history_post_ids}}`; `Idempotency-Key` supported; links count 23 characters.
- Media upload v2: `POST /2/media/upload/initialize`, `/{id}/append`, `/{id}/finalize`, status `GET /2/media/upload?command=STATUS&media_id=`. The mock wraps every answer in `data` (best effort); video finalize returns `processing_info`.
- 429: `retry-after`, `x-rate-limit-*` headers and a problem body with `limit_scope`, `limit_window`, `retry_after`.
- Duplicate content: the docs do not show it; the mock answers 403 "You are not allowed to create a Tweet with duplicate content." (best effort).

## LinkedIn

Docs: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow and under /linkedin/marketing/community-management/: shares/posts-api, shares/images-api, shares/network-update-social-actions, organizations/organization-access-control-by-role, organizations/follower-statistics, organizations/share-statistics, organizations/organization-lookup-api.

- The mock refuses permission lists that go beyond one of the two kinds of app in `docs/networks/linkedin.md` (`unauthorized_scope_error`), answers `/v2/userinfo` only with `openid`, `/v2/me` only with `r_basicprofile`, and lists company pages only with `rw_organization_admin`.
- Every `/rest` call needs `Linkedin-Version: YYYYMM` and `X-Restli-Protocol-Version: 2.0.0`. Token has no refresh for most apps (60 days, member re-authorizes).
- `POST /rest/posts` answers 201 with an empty body and the post URN in `x-restli-id`. Images: `POST /rest/images?action=initializeUpload`, then PUT the bytes to the returned `uploadUrl`.
- `GET /v2/userinfo` (OpenID) is used to learn the member id (best effort, not on the pages read). Error bodies beyond `status` and `message` (the `code` values come from the documented error table) are best effort. Duplicate post: 422 `DUPLICATE_POST` (best effort).
- Company pages: `organizationAcls`, follower count `networkSizes/{org}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, post statistics `organizationalEntityShareStatistics`, `socialActions/{urn}`.

## Bluesky (AT Protocol)

Docs: lexicon files https://github.com/bluesky-social/atproto/tree/main/lexicons/com/atproto (server/createSession, server/refreshSession, repo/createRecord, repo/uploadBlob). The docs.bsky.app pages returned no readable content, so the feed and profile shapes (`getAuthorFeed`, `getPosts`, `getProfile`, post record, facets by UTF-8 byte offsets, error body `{error, message}`) are best effort.

- 300 graphemes per post. An expired access token answers 400 `ExpiredToken`; rate limit 429 with `ratelimit-*` and `retry-after`.

## Facebook Pages and Instagram (Graph API v27.0)

Docs: https://developers.facebook.com/docs/graph-api/changelog, /facebook-login/guides/advanced/manual-flow, /facebook-login/guides/access-tokens/get-long-lived, /pages-api/posts, /video-api/guides/publishing, /graph-api/guides/error-handling, /graph-api/overview/rate-limiting, /platforminsights/page, /instagram-platform/content-publishing, /instagram-platform/insights.

- Version segment (`/v27.0/`) is optional in the mock. Page tokens come from `/me/accounts` and do not expire. Posting needs the Page's own token (a user token gets error 200).
- Insights use the 2025+ names (`post_media_view`, `page_media_view`); removed metrics such as `post_impressions` return error 100 on the real API.
- Error codes: 190 token expired, 4/17/32/613 rate limits, 506 duplicate, 200 permission.
- Instagram: container (`/{ig}/media` with `image_url`), poll `status_code`, `/media_publish`; publishing limit 100 per 24 hours. `followers_count` read via `fields` is best effort. The mock serves Instagram from the same Graph base as Facebook (`META_GRAPH_URL`).

## Threads

Docs: https://developers.facebook.com/docs/threads (posts, reference/publishing, get-started/get-access-tokens-and-permissions, get-started/long-lived-tokens, insights).

- The current hosts are `graph.threads.com` and `threads.com` (not `threads.net`). The network guard blocks both families.
- Container then `threads_publish` (republishing the same `creation_id` returns the same post id); 500 characters; 250 posts per 24 hours; long-lived token 60 days via `th_exchange_token`, refreshed with `th_refresh_token`. General API errors use the Graph error body (best effort).

## YouTube Data API v3

Docs: https://developers.google.com/youtube/v3/revision_history, /docs/videos/insert, /determine_quota_cost, /guides/uploading_a_video, /guides/using_resumable_upload_protocol, /docs/thumbnails/set, /docs/errors, and https://developers.google.com/identity/protocols/oauth2.

- Resumable upload: start with `POST /upload/youtube/v3/videos?uploadType=resumable` (answers the session URL in `Location`), then PUT bytes; 308 with `Range` while incomplete, 201 with the video when done.
- Always send `privacyStatus` (the default is now public). Uploads are one quota unit in the Video Uploads bucket from 2026-06-01. The mock answers 403 `quotaExceeded` when a failure is injected.
- Recent uploads come from `playlistItems.list` on the channel's uploads playlist, statistics from `videos.list` (counts are strings). `invalid_grant` for a revoked refresh token is best effort.

## Connecting and keeping accounts (group 13)

- Redirect URI is exactly `${APP_URL}/api/accounts/callback/<network>`; register that on each network's developer page. Only X differs, and only for a Studio at `localhost`: there it is the same address with `127.0.0.1`, and the callback sends the browser on to `APP_URL`. The `state` value is 32 random bytes bound to the member and the browser session, valid 10 minutes and consumed on first use, including after a Cancel.
- Scopes asked for: X `tweet.read tweet.write users.read media.write offline.access` (PKCE S256); LinkedIn `openid profile w_member_social` for a profile app and `r_basicprofile w_member_social r_organization_social w_organization_social rw_organization_admin` for a company-page app (see `docs/networks/linkedin.md`); Facebook `pages_show_list pages_manage_posts pages_read_engagement read_insights`; Instagram `pages_show_list pages_read_engagement instagram_basic instagram_content_publish instagram_manage_insights`; Threads `threads_basic threads_content_publish threads_manage_insights`; YouTube `youtube.upload` and `youtube.readonly` with offline access (PKCE).
- Refresh: X and YouTube refresh with a refresh token; LinkedIn refreshes only when the app is a partner app that is given a refresh token (the mock now issues one, valid 365 days); Bluesky renews its session with `refreshSession`; Facebook Page tokens and Instagram (through the Page) do not expire, and Threads long-lived tokens are refreshed with `th_refresh_token`. A 4xx other than 408 and 429 on refresh means the grant is gone and the account becomes "Reconnect needed".
- Revoke on disconnect: X (`/2/oauth2/revoke`), LinkedIn (`/oauth/v2/revoke`), Google (`/revoke`) and Bluesky (`deleteSession`) revoke access and refresh tokens. Meta and Threads have no revoke call for a token, so the Studio deletes its copy and tells the member to remove the app in the network's settings.

## Adapters (group 14)

Checked on 2026-12-21. Adapter code is in `packages/networks/src/adapters/`. Docs read while writing each adapter are listed under its network below; corrections made to the mock or to the media table are noted.

### Media table corrections (14.1)

- X video: 512 MB and 20 minutes for `tweet_video` (docs.x.com/x-api/media/quickstart/media-upload-chunked). The table said 140 seconds, which is the `dm_video` limit.
- Instagram: a carousel takes up to 20 items and a feed image is 8 MB JPEG, 4:5 to 1.91:1, caption 2,200 characters, 30 hashtags (developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media). The table said 10.
- Threads: images are JPEG or PNG, 8 MB, up to 10:1; a width under 320 is scaled up and anything over 4096 is scaled down, so neither is refused (developers.facebook.com/docs/threads/posts). The table's 320 and 1440 pixel limits were removed. Text is 500 characters and an emoji counts as its UTF-8 bytes.
- LinkedIn video: 3 seconds to 30 minutes, 75 KB to 500 MB, MP4 (learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api). The table said 5 GB, which is the upload field's ceiling, not the spec.
- X characters: links count 23, characters outside U+0000-U+10FF, U+2000-U+200D, U+2010-U+201F and U+2032-U+2037 count 2 (emoji, CJK). The mock's `xLength` now follows this.

### X adapter (14.2)

Docs read 2026-12-21: https://docs.x.com/x-api/posts/creation-of-a-post, /x-api/media/quickstart/media-upload-chunked, /x-api/media/metadata-create, /x-api/users/get-posts, /x-api/fundamentals/rate-limits, /resources/fundamentals/authentication/oauth-2-0/authorization-code.

- Upload: `POST /2/media/upload/initialize` (JSON `media_type`, `total_bytes`, `media_category`), `/{id}/append` as multipart with `segment_index` and a `media` file part (4 MB segments, the docs allow 8 MB), `/{id}/finalize`, then `GET /2/media/upload?command=STATUS&media_id=` while `processing_info.state` is pending or in progress. Alt text: `POST /2/media/metadata` `{id, metadata:{alt_text:{text}}}` (1,000 characters). The mock gained this route and multipart appends.
- Post: `POST /2/tweets` `{text, media:{media_ids}}` with an `Idempotency-Key` header. Recent: `GET /2/users/{id}/tweets?start_time=` (second precision, the mock now compares times, not strings). Metrics: `GET /2/tweets?ids=&tweet.fields=public_metrics,non_public_metrics` (private numbers fall back to public when refused). Followers: `GET /2/users/me?user.fields=public_metrics`.
- Errors: 429 uses `retry-after` or `x-rate-limit-reset`; 403 duplicate content is permanent; 401 is revoked.

### LinkedIn adapter (14.3)

Docs read 2026-12-21: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api, /shares/images-api, /shares/videos-api (version 2026-11 pages), /organizations/share-statistics, /organizations/follower-statistics, /shares/network-update-social-actions.

- Every call sends `Linkedin-Version` (from `LINKEDIN_VERSION`, default in config) and `X-Restli-Protocol-Version: 2.0.0`. `POST /rest/posts` answers 201 with the URN in `x-restli-id`. One image or a video goes in `content.media`, two or more images in `content.multiImage.images`; `altText` per image.
- Videos API (the mock now has it): `POST /rest/videos?action=initializeUpload`, PUT each 4 MiB part to its `uploadUrl` and keep the `ETag`, `POST ?action=finalizeUpload` with the ETags in order, then poll `GET /rest/videos/{urn}` until `AVAILABLE`. File size is 75 KB to 500 MB, 3 seconds to 30 minutes, MP4.
- Post text is "little text": the characters `\ | { } @ [ ] ( ) < > * _ ~` are escaped with a backslash or the post is cut short. `#` is left alone so hashtags work.
- No idempotency key exists; a crashed send is recovered with `findRecent` (`GET /rest/posts?q=author&author=`). Company page numbers come from `organizationalEntityShareStatistics` (names `impressionCount`, `clickCount`, `likeCount`, `commentCount`, `shareCount`, `engagement`) and followers from `networkSizes`. Personal posts only give likes and comments from `socialActions`; where the network refuses, the snapshot says so.

### Bluesky adapter (14.4)

Docs read 2026-12-21: lexicons in https://github.com/bluesky-social/atproto/tree/main/lexicons (com/atproto/server/createSession, repo/uploadBlob, repo/createRecord, repo/getRecord; app/bsky/feed/post, feed/getPosts, feed/getAuthorFeed, actor/getProfile, richtext/facet, embed/images, embed/external, embed/video). The docs.bsky.app guide pages redirect to bsky.network and were not readable, so behaviour not stated in a lexicon is **best effort**.

- Post record: `text`, `createdAt`, link facets (`app.bsky.richtext.facet#link`) and hashtag facets (`#tag`) with UTF-8 **byte** offsets. Images: `app.bsky.embed.images` (blob up to 1,000,000 bytes, `alt`), max 4. A post with only a link gets `app.bsky.embed.external` (uri, title, description from the link preview the composer passes; no thumbnail yet).
- Video: the adapter uploads the MP4 with `uploadBlob` and sends `app.bsky.embed.video`. The real network also has a separate video service (`app.bsky.video.uploadVideo` with a service auth token); whether a direct blob is accepted by every PDS is not stated in the lexicon, so this is best effort and is what `pnpm test:live` should confirm first.
- Idempotency: the record key (`rkey`) is a valid 13 character TID derived from the delivery's attempt id. A retry names the same record; if the network answers "already exists", the adapter reads it back with `getRecord` and returns it instead of an error (the mock follows this; whether the real PDS words it that way is best effort).
- Metrics from `getPosts` (`likeCount`, `repostCount`, `replyCount`, `quoteCount`), followers from `getProfile` (`followersCount`), recent posts from `getAuthorFeed` filtered by `createdAt`. Sign-in is `createSession` with the app password (`signIn` on the adapter).

### Facebook Pages adapter (14.5)

Docs read 2026-12-21: https://developers.facebook.com/docs/pages-api/posts, /video-api/guides/publishing, /graph-api/guides/error-handling, /graph-api/overview/rate-limiting, /platforminsights/page.

- Publishing needs the Page's own token (`pages_manage_posts`), sent as a bearer header. Text and link: `POST /{page}/feed` `{message, link}`. One picture: `POST /{page}/photos` as multipart (`source`, `caption`, `alt_text_custom`); a link cannot ride along with a photo, so it is put in the caption. Several pictures: each photo uploaded with `published=false`, then one `POST /{page}/feed` with `attached_media`. Video: `POST /{page}/videos` multipart `source` with `description` and `title`.
- Video: the current publishing guide describes a resumable flow that starts at `/<APP_ID>/uploads` with a **user** token; Studio keeps only the Page token, so the adapter uses the direct upload. The table now says 1 GB and 20 minutes for Facebook video (it said 10 GB and 4 hours).
- Insights per post: `post_media_view`, `post_reactions_like_total`, `post_reactions_love_total`, `post_reactions_wow_total` (the metrics named on the page; Meta keeps removing older ones, so a metric answered with error 100 is left out and the others are kept). Followers: `GET /{page}?fields=followers_count`. Recent: `GET /{page}/published_posts?since=<unix>`.
- Errors: code 190 revoked; 4, 17, 32, 613 and 2 temporary; 506 duplicate and 200 permission permanent. Mock gained multipart parsing, `published=false` photos, `attached_media` and `since`.

### Instagram adapter (14.6)

Docs read 2026-12-21: https://developers.facebook.com/docs/instagram-platform/content-publishing and /instagram-platform/instagram-graph-api/reference/ig-user/media (limits listed there: JPEG 8 MB, 4:5 to 1.91:1, Reels 3 seconds to 15 minutes and 300 MB, caption 2,200, 30 hashtags, carousel up to 20, 400 containers per 24 hours, 100 API posts per 24 hours; the page also says 50 for carousels, which contradicts itself, so the 100 stands and `content_publishing_limit` is the source of truth).

- Flow: `POST /{ig}/media` (image: `image_url`, `caption`, `alt_text`; video: `media_type=REELS`, `video_url`, `share_to_feed`), poll `GET /{container}?fields=status_code,status` until `FINISHED` (`IN_PROGRESS` waits, `ERROR` is permanent, `EXPIRED` permanent), then `POST /{ig}/media_publish` with `creation_id`, then `GET /{media}?fields=permalink`. Carousel: one container per item with `is_carousel_item=true` (video items use `media_type=VIDEO`), then `media_type=CAROUSEL` with `children` and the caption. Feed videos are `REELS`; `VIDEO` is only accepted for carousel items.
- Polling waits 2, 5, 10, 20, 30 then 60 seconds, ten polls in all (the docs ask for at most once a minute for 5 minutes). Still in progress after that is a temporary error, so the publisher tries again later; no post exists until `media_publish`.
- Media comes from a signed public address (`publicUrl()`); a file without one is refused. Metrics per media: `reach`, `views`, `likes`, `comments`, `shares`, `saved`, `total_interactions`; metrics the network refuses are left out. Followers: `followers_count`. Recent: `GET /{ig}/media`.
- Mock: containers, carousels, `IN_PROGRESS` for the first two polls of a video, and `ERROR` when the media address contains `mock-fail`.

### Threads adapter (14.7)

Docs read 2026-12-21: https://developers.facebook.com/docs/threads/posts (500 characters with emoji counted as UTF-8 bytes; JPEG or PNG 8 MB up to 10:1; video MOV or MP4 up to 1 GB, 5 minutes, 0.01:1 to 10:1; carousels 2 to 20 items; 250 posts per 24 hours), /threads/reference/publishing, /threads/insights.

- Flow: `POST /{user}/threads` (`media_type` TEXT, IMAGE, VIDEO or CAROUSEL, `text`, `image_url`, `video_url`, `alt_text`, `link_attachment` for TEXT only), poll `GET /{container}?fields=status,error_message` (IN_PROGRESS, FINISHED, ERROR, EXPIRED), `POST /{user}/threads_publish`, `GET /{id}?fields=permalink`. A carousel is one container per item with `is_carousel_item=true`, then `CAROUSEL` with `children` and the text.
- The link is appended to the text and, for a text-only post, also sent as `link_attachment` for the preview card. The pages read do not say whether the attached link counts toward the 500 characters, so the counter counts it (safer). Best effort until `pnpm test:live` confirms.
- Metrics per post: `views`, `likes`, `replies`, `reposts`, `quotes`, `shares`; followers from `threads_insights?metric=followers_count` (`total_value.value`). Threads has no per-token revoke, so `revoke` says unsupported (group 13).
- The old documented minimum width (320) and maximum width (1440) were removed from the media table: Threads scales both.

### YouTube adapter (14.8)

Docs read 2026-12-21: https://developers.google.com/youtube/v3/docs/videos/insert, /guides/using_resumable_upload_protocol, /determine_quota_cost, /docs/playlistItems/list, /docs/videos/list, /docs/channels/list, /docs/errors.

- Upload: `POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` with `X-Upload-Content-Length` and `X-Upload-Content-Type`, JSON `snippet.title`, `snippet.description`, `status.privacyStatus` and `selfDeclaredMadeForKids`. The session address comes back in `Location`; the bytes go up with `PUT` in 8 MiB chunks (a multiple of 256 KiB) using `Content-Range`; `308` plus a `Range` header means continue from there; `200` or `201` carries the video resource. Three answers in a row with no progress is a temporary error.
- The privacy status is always sent (default `private`; the composer chooses). Unverified API projects have uploads locked to private until Google audits the app, which the API does not report as an error. Title is the first line of the text unless one is given, cut to 100; description up to 5,000.
- Quota: error reason `quotaExceeded` (also `dailyLimitExceeded`, `uploadLimitExceeded`) is permanent with the words "try again tomorrow"; the publisher does not retry it. Recent uploads: `playlistItems.list` on the uploads playlist (channel id with `UC` replaced by `UU`). Statistics from `videos.list?part=statistics` (counts are strings, converted); subscriber count from `channels.list?part=statistics&mine=true`, null when the channel hides it.

### Live smoke test (14.9)

`pnpm test:live` runs `tools/live-smoke.ts`, a plain script (not a vitest project, so the network guard in every test is untouched). A network runs only when all its variables are set, and then posts a marked test post, reads it back with `findRecent`, deletes it (`remove`) and reads again. Networks without variables are skipped and the output names the variables; with none set the whole run is skipped and exits 0. Variables: X `LIVE_X_ACCESS_TOKEN`, `LIVE_X_USER_ID`; LinkedIn `LIVE_LINKEDIN_ACCESS_TOKEN`, `LIVE_LINKEDIN_AUTHOR_URN`; Bluesky `LIVE_BLUESKY_HANDLE`, `LIVE_BLUESKY_APP_PASSWORD`; Facebook `LIVE_FACEBOOK_PAGE_ID`, `LIVE_FACEBOOK_PAGE_TOKEN`; Instagram `LIVE_INSTAGRAM_ACCOUNT_ID`, `LIVE_INSTAGRAM_PAGE_TOKEN` (read only, because Instagram's API has no delete); Threads `LIVE_THREADS_USER_ID`, `LIVE_THREADS_ACCESS_TOKEN`; YouTube `LIVE_YOUTUBE_CHANNEL_ID`, `LIVE_YOUTUBE_ACCESS_TOKEN`, `LIVE_YOUTUBE_VIDEO_FILE` (a small MP4, uploaded private). `LIVE_<NETWORK>_API_URL` points a run at another host; the unit tests use it to run the whole flow against the mock servers.

Delete calls (used only by this test): X `DELETE /2/tweets/{id}`, LinkedIn `DELETE /rest/posts/{urn}`, Bluesky `com.atproto.repo.deleteRecord`, Facebook `DELETE /{post-id}`, Threads `DELETE /{id}` (best effort: not on the pages read), YouTube `DELETE /youtube/v3/videos?id=`. The mock follows these.

### Defaults corrected from the docs

`THREADS_API_URL` and `THREADS_AUTH_URL` now default to `graph.threads.com` and `threads.com` (decision 42 said so but the defaults still had `threads.net`), and `META_GRAPH_VERSION` to `v27.0`.

### First comment (read 2026-12-27)

- X: `POST /2/tweets` with `reply.in_reply_to_tweet_id` and the scopes the Studio has. The price list (https://docs.x.com/x-api/getting-started/pricing.md) names $0.015 per created post and $0.200 when it contains an address. That replying to one's own post is allowed comes from another site (https://opentweet.io/how-to/fix-x-api-reply-restriction), not from X.
- LinkedIn: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api names only `w_member_social_feed` and `w_organization_social_feed`. Whether `w_member_social` is enough is not known. The longest comment is not stated; 1,250 is assumed.
- Bluesky: a post record with `reply.root` and `reply.parent`. From general knowledge, not read again.
- Threads: `threads_manage_replies` (https://developers.facebook.com/documentation/threads/retrieve-and-manage-replies/create-replies).
- Instagram: `instagram_manage_comments` (https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments).
- Facebook: `pages_manage_engagement`, with `pages_read_engagement` and `pages_read_user_engagement` (https://developers.facebook.com/documentation/pages-api/comments-mentions). The Studio asks only for `pages_manage_engagement` in addition; not tried against Facebook.
- YouTube: `youtube.force-ssl`, 1 to 10,000 characters, 50 quota units (https://developers.google.com/youtube/v3/docs/commentThreads/insert).
