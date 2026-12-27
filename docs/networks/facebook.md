# Facebook Pages setup

In the Studio, an Owner enters the client values on the Accounts page with Set up both, the one button beside Facebook and Instagram (it says Set up Facebook while Instagram still has accounts from an earlier setup): the page shows the steps and the exact callback address with a copy button, and the values are stored encrypted. It shares one Meta app with Instagram, so saving it once covers both. The environment variables in this file are an optional override: when both are set on the server, they win and the form says "Set by the server".

Studio posts to Facebook Pages through the Graph API with the Page's own access token. It uses the same Meta app as Instagram. Official docs: https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow, /pages-api/posts, /graph-api/guides/error-handling. Checked 2026-12-21; app steps checked 2026-12-23 (https://developers.facebook.com/docs/development/create-an-app/ and its pages-use-case page).

## Create the developer app

1. Sign in at https://developers.facebook.com with a personal account that administers the Page, and register as a developer.
2. Create an app. Meta asks for use cases instead of an app type: choose Manage everything on your Page, and for Instagram also Manage messaging and content on Instagram. A use case cannot be removed later, and Meta greys out the ones that do not fit together. Facebook Login for Business comes with the use case.
3. Open the Page use case, choose Customize, and add `pages_manage_posts`, `pages_read_engagement` and `read_insights`. `pages_show_list` is always there.
4. Under App settings, Basic, copy the App ID and App Secret.
5. The app does not have to be published while testing; people with a role on the app (admins, developers, testers) can connect Pages they manage. Publish it once the permissions are approved.

## Redirect URL

Under Facebook Login for Business, Settings, add to the redirect URIs exactly:

`https://studio.example.com/api/accounts/callback/facebook`

For a local run use a development app with `http://localhost:3010/api/accounts/callback/facebook`.

## Permissions

Studio asks for `pages_show_list pages_manage_posts pages_read_engagement read_insights`.

- `pages_show_list` lets the member choose a Page.
- `pages_manage_posts` publishes to the Page.
- `pages_read_engagement` and `read_insights` read post numbers and followers.

The Page token that Studio keeps does not expire. If the member changes their Facebook password or removes the app, the token stops working and the account shows "Reconnect needed".

## Environment

These variables are shared with Instagram.

| Variable             | Purpose                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `META_APP_ID`        | App ID (required)                                                        |
| `META_APP_SECRET`    | App Secret (required)                                                    |
| `META_GRAPH_VERSION` | Graph API version, default `v27.0`. Meta retires old versions over time. |
| `META_GRAPH_URL`     | Graph host, default `https://graph.facebook.com`. Change only for mocks. |
| `META_AUTH_URL`      | Sign-in host, default `https://www.facebook.com`. Change only for mocks. |

## Review

Meta's App Review is required before people who have no role on the app can use `pages_manage_posts`, `pages_read_engagement` and `read_insights` (advanced access). The app must be in Live mode, and Meta may ask for Business Verification. Meta's pages do not give a fixed review time, so none is stated here. Without review, Studio works for people who hold a role on the app, which is enough for a company's own Pages.

## Things to know

- First comment: needs `pages_manage_engagement`. Add it to the Meta app, name the network in `FIRST_COMMENT_NETWORKS`, then connect the accounts again. Do it in this order: a permission the app does not have makes connecting fail. Not tried against the real network.
- A photo post cannot carry a link preview; Studio puts the link in the caption.
- Video goes through the direct upload (1 GB, 20 minutes), because the resumable flow needs a user token that Studio does not keep.
- Meta removes insight metrics over time; a metric that answers error 100 is left out and the rest are kept.
