# X setup

In the Studio, an Owner enters the client values on the Accounts page with Set up X: the page shows the steps and the exact callback address with a copy button, and the values are stored encrypted. The environment variables in this file are an optional override: when both are set on the server, they win and the form says "Set by the server".

Studio posts to X through API v2 with OAuth 2.0 authorization code and PKCE (S256). Official docs: https://docs.x.com/x-api/posts/creation-of-a-post, /x-api/media/quickstart/media-upload-chunked, /resources/fundamentals/authentication/oauth-2-0/authorization-code. Checked 2026-12-21; app steps, pricing and callback rules checked 2026-12-23 (https://docs.x.com/fundamentals/developer-apps, https://docs.x.com/x-api/getting-started/pricing).

## Create the developer app

1. Sign in at https://console.x.com with the X account that will own the app and accept the developer agreement.
2. Create an app. X charges per use and has no subscription: buy credits in the console before Studio can post. The console shows the current prices.
3. In the app's User authentication settings turn on OAuth 2.0. Set the app type to Web App (a confidential client), because Studio keeps a client secret on the server.
4. Set the permission to read and write. Studio never asks for direct messages.
5. Copy the OAuth 2.0 Client ID and Client Secret. X shows the secret only once.

## Redirect URL

Register exactly this callback URL (no wildcards, no trailing slash):

`https://studio.example.com/api/accounts/callback/x`

The address must match `APP_URL` plus `/api/accounts/callback/x`. X does not accept `localhost`. When `APP_URL` is a `localhost` address, Studio registers and sends the same address with `127.0.0.1`, for example `http://127.0.0.1:3010/api/accounts/callback/x`, and the setup form shows that one. Register it on a separate development app. After the sign-in X returns to 127.0.0.1, and Studio sends the browser on to its own address, where the session is.

## Scopes

Studio asks for `tweet.read tweet.write users.read media.write offline.access`. `offline.access` gives a refresh token; without it the connection would end after two hours. X rotates the refresh token on every refresh, and Studio stores the new one each time.

## Environment

| Variable          | Purpose                                                          |
| ----------------- | ---------------------------------------------------------------- |
| `X_CLIENT_ID`     | OAuth 2.0 Client ID (required, leave empty to switch X off)      |
| `X_CLIENT_SECRET` | OAuth 2.0 Client Secret (required)                               |
| `X_API_URL`       | API host, default `https://api.x.com`. Change only for the mock. |
| `X_AUTH_URL`      | Sign-in host, default `https://x.com`. Change only for the mock. |

With either client setting empty, the Accounts page uses the values an Owner saved with Set up X. With neither, the X row says "Set up needed".

## Review

X has no app review step in the docs read. Posting stops when the credits run out.

## Things to know

- First comment: works with the scopes above. X charges for it like for a post, and more when it contains an address ($0.200 against $0.015, https://docs.x.com/x-api/getting-started/pricing.md, read 2026-12-27).
- Links count as 23 characters, and emoji and CJK characters count as 2.
- Duplicate text is refused by X; Studio treats that as a permanent failure for that account.
- Rate limits answer 429 with `retry-after`; Studio waits and retries.
