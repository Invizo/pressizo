# Threads setup

In the Studio, an Owner enters the client values on the Accounts page with Set up Threads: the page shows the steps and the exact callback address with a copy button, and the values are stored encrypted. The environment variables in this file are an optional override: when both are set on the server, they win and the form says "Set by the server".

Threads has its own app credentials and sign-in host, separate from the Meta app used for Facebook and Instagram. Official docs: https://developers.facebook.com/docs/threads (posts, reference/publishing, get-started/get-access-tokens-and-permissions, get-started/long-lived-tokens, insights). Checked 2026-12-21; app steps and callback rules checked 2026-12-23 (https://developers.facebook.com/docs/development/create-an-app/threads-use-case/).

## Create the developer app

1. In https://developers.facebook.com create an app with the use case Access the Threads API, or add that use case to the Meta app you already have. Meta says it can share an app with Manage everything on your Page.
2. Open the use case, choose Customize, and add `threads_content_publish` and `threads_manage_insights`. `threads_basic` is always there.
3. In the use case's Settings copy the Threads App ID and Threads App Secret. They differ from the Facebook App ID and Secret.
4. Until the app is approved, add the Threads accounts that will connect as Threads testers (App roles, Roles), and accept the invite from the account in Threads under Account settings, Website permissions.

## Redirect URL

Add exactly:

`https://studio.example.com/api/accounts/callback/threads`

Threads cannot be connected from a Studio at `http://localhost`: "Threads apps do not accept `localhost` in redirect URLs", and the redirect has to be https (Meta's sample app, https://github.com/fbsamples/threads_api). The setup form says so when the Studio runs at an http address. Connect Threads in the Studio at its public https address.

## Permissions

Studio asks for `threads_basic threads_content_publish threads_manage_insights`.

## Environment

| Variable             | Purpose                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `THREADS_APP_ID`     | Threads App ID (required)                                                |
| `THREADS_APP_SECRET` | Threads App Secret (required)                                            |
| `THREADS_API_URL`    | API host, default `https://graph.threads.com`. Change only for the mock. |
| `THREADS_AUTH_URL`   | Sign-in host, default `https://threads.com`. Change only for the mock.   |

## Review

Meta's App Review applies to Threads permissions as well: accounts that are not testers on the app need the permissions approved at advanced access. The pages read give no review time, so none is stated.

## Things to know

- First comment: needs `threads_manage_replies`. Add it to the Threads app, name the network in `FIRST_COMMENT_NETWORKS`, then connect the accounts again. Do it in this order: a permission the app does not have makes connecting fail. Not tried against the real network.
- Long-lived tokens last 60 days. Studio refreshes them before they expire; a token that has already expired cannot be refreshed and needs a reconnect.
- Threads has no call to revoke a single token. Disconnecting deletes Studio's copy and tells the member to remove the app in Threads settings.
- Posts are 500 characters, with emoji counted as their UTF-8 bytes. Studio counts the attached link as part of the text.
- Limit: 250 posts per 24 hours.
- Media is fetched from a signed public address, as with Instagram.
