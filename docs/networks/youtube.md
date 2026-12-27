# YouTube setup

In the Studio, an Owner enters the client values on the Accounts page with Set up YouTube: the page shows the steps and the exact callback address with a copy button, and the values are stored encrypted. The environment variables in this file are an optional override: when both are set on the server, they win and the form says "Set by the server".

Studio uploads videos with the YouTube Data API v3 resumable upload, signing in through Google OAuth with offline access and PKCE. Official docs: https://developers.google.com/youtube/v3/guides/uploading_a_video, /guides/using_resumable_upload_protocol, /determine_quota_cost, and https://developers.google.com/identity/protocols/oauth2. Checked 2026-12-21.

## Create the developer app

1. Open https://console.cloud.google.com, create a project, and enable YouTube Data API v3 under APIs and services.
2. Configure the OAuth consent screen: app name, support address, and the two scopes below. Add test users while the app is in Testing.
3. On the Clients page create a client of type Web application.
4. Copy the Client ID and Client secret.

## Redirect URL

Add to Authorized redirect URIs exactly:

`https://studio.example.com/api/accounts/callback/youtube`

For a local run create a second client with `http://localhost:3010/api/accounts/callback/youtube`.

## Scopes

Studio asks for `https://www.googleapis.com/auth/youtube.upload` and `https://www.googleapis.com/auth/youtube.readonly`, with `access_type=offline` so Google issues a refresh token.

## Environment

| Variable               | Purpose                                                                        |
| ---------------------- | ------------------------------------------------------------------------------ |
| `GOOGLE_CLIENT_ID`     | OAuth client ID (required)                                                     |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret (required)                                                 |
| `YOUTUBE_API_URL`      | Data API host, default `https://www.googleapis.com`. Change only for the mock. |
| `YOUTUBE_UPLOAD_URL`   | Upload host, default `https://www.googleapis.com`. Change only for the mock.   |
| `GOOGLE_AUTH_URL`      | Sign-in host, default `https://accounts.google.com`. Change only for the mock. |
| `GOOGLE_TOKEN_URL`     | Token and revoke host, default `https://oauth2.googleapis.com`. Mock only.     |

## Review

Two reviews can apply, and neither has a processing time in the pages read, so none is stated here:

- OAuth app verification by Google, needed to leave Testing mode (test-user limit and a seven-day refresh token expiry apply while the app is in Testing) when the app requests sensitive scopes.
- A YouTube API compliance audit. The docs say videos uploaded by an API project that has not passed the audit are locked to private. The API does not report this as an error, so a post can look successful and still be private.

## Things to know

- First comment: needs `https://www.googleapis.com/auth/youtube.force-ssl`. Add it to the consent screen, name the network in `FIRST_COMMENT_NETWORKS`, then connect the accounts again. Do it in this order: a permission the app does not have makes connecting fail. Not tried against the real network. Each comment costs 50 quota units.
- The privacy status is always sent; the composer chooses it and the default is private.
- Quota is counted per Google Cloud project per day. A `quotaExceeded` answer is permanent for the day: Studio does not retry and tells the member to try again tomorrow.
- Title is up to 100 characters and the description up to 5,000.
- Disconnecting revokes the token at Google.
