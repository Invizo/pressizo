# Instagram setup

In the Studio, an Owner enters the client values on the Accounts page with Set up both, the one button beside Facebook and Instagram (it says Set up Instagram while Facebook still has accounts from an earlier setup): the page shows the steps and the exact callback address with a copy button, and the values are stored encrypted. It shares one Meta app with Facebook, so if Facebook is saved there is nothing more to do. The environment variables in this file are an optional override: when both are set on the server, they win and the form says "Set by the server".

Studio publishes to Instagram professional (Business or Creator) accounts through the Instagram Graph API, reached through the Facebook Page that the account is linked to. It uses the same Meta app as Facebook. Official docs: https://developers.facebook.com/docs/instagram-platform/content-publishing and /instagram-platform/instagram-graph-api/reference/ig-user/media. Checked 2026-12-21; app steps checked 2026-12-23 (https://developers.facebook.com/docs/development/create-an-app/instagram-use-case/).

## Create the developer app

Use the Meta app described in `facebook.md`: App ID and App Secret from App settings, Basic. Add the use case Manage messaging and content on Instagram, open Customize and choose API setup with Facebook Login (an app can have only one of the two Instagram setups, and Studio signs in through Facebook). Add all required permissions, and check that `instagram_content_publish` and `instagram_manage_insights` are among them.

The Instagram account must be a professional account and must be linked to a Facebook Page in Instagram's account settings. A personal Instagram account cannot publish through the API.

## Redirect URL

Add to Valid OAuth Redirect URIs exactly:

`https://studio.example.com/api/accounts/callback/instagram`

For a local run use `http://localhost:3010/api/accounts/callback/instagram` on a development app.

## Permissions

Studio asks for `pages_show_list pages_read_engagement instagram_basic instagram_content_publish instagram_manage_insights`.

Posting uses the linked Page's token, so Studio stores the Page token and the Page id with the account.

## Environment

Shared with Facebook.

| Variable             | Purpose                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `META_APP_ID`        | App ID (required)                                                        |
| `META_APP_SECRET`    | App Secret (required)                                                    |
| `META_GRAPH_VERSION` | Graph API version, default `v27.0`                                       |
| `META_GRAPH_URL`     | Graph host, default `https://graph.facebook.com`. Change only for mocks. |
| `META_AUTH_URL`      | Sign-in host, default `https://www.facebook.com`. Change only for mocks. |

## Review

Meta's App Review is required for `instagram_content_publish`, `instagram_manage_insights` and the other permissions above before people without a role on the app can use them. As with Facebook, the pages read give no review time, so none is stated. People with a role on the app can connect their own accounts without review.

## Things to know

- First comment: needs `instagram_manage_comments`. Add it to the Meta app, name the network in `FIRST_COMMENT_NETWORKS`, then connect the accounts again. Do it in this order: a permission the app does not have makes connecting fail. Not tried against the real network.
- Instagram cannot fetch media from a Studio on your own computer: its file storage has no public address. An account can be connected there, but publishing works only from a deployed Studio.
- Instagram fetches the media from a public address. Studio hands it a signed link that expires, so the files are never public.
- A picture must be a JPEG up to 8 MB with an aspect ratio between 4:5 and 1.91:1. A post without media is refused; the composer says so before sending.
- The limit is 100 API posts per 24 hours per account.
- Container processing is polled up to ten times. If it is still in progress, Studio retries later; no post exists until the publish call.
- Instagram's API has no delete call, so Studio cannot remove a post it published.
