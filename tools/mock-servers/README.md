# Mock servers

One process (port 4010, the `mocks` service of `compose.test.yaml` or `pnpm --filter @studio/mock-servers start`) that stands in for GitHub and the seven networks. Nothing here reaches a real host. Response shapes and the doc pages they follow: `docs/network-apis.md`.

## In tests

```ts
import { startMockServer, fakeAppJwt, startReceiver } from "@studio/mock-servers/testing"; // in-process, free port
import { mockControl } from "@studio/mock-servers/client"; // for the compose mock at MOCKS_URL

const control = mockControl(process.env.MOCKS_URL ?? "http://localhost:4010");
await control.reset(); // before every test
await control.fail({ service: "x", status: 429, retryAfterSeconds: 60 });
// ... run the code under test ...
expect(await control.posted({ service: "x" })).toHaveLength(0);
```

## Control endpoint (`/control`)

| Call                                                                                                                | Does                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /reset`                                                                                                       | forget faults, posts, request log, tokens, and put the GitHub repo back to its seed                                                                                                                                                                                                                                                         |
| `POST /faults` `{service, status, times?, method?, pathIncludes?, retryAfterSeconds?, duplicate?, body?, headers?}` | the next `times` matching requests (default 1, `null` = until cleared) get the network's own error body and status. `status` 400 to 599; `status: 0` with `duplicate: true` uses that network's duplicate status. `service`: github, x, linkedin, bluesky, meta (Facebook and Instagram), threads, youtube (also the Google token endpoint) |
| `GET /faults`, `DELETE /faults[?service=]`, `DELETE /faults/:id`                                                    | list or clear                                                                                                                                                                                                                                                                                                                               |
| `GET /posted[?service=&network=]`                                                                                   | what was accepted as published (id, network, accountId, text, mediaIds, url, createdAt)                                                                                                                                                                                                                                                     |
| `GET /requests[?service=&limit=]`                                                                                   | request log, Authorization redacted, `faultId` set when a fault answered                                                                                                                                                                                                                                                                    |
| `POST /tokens/expire` `{service}`                                                                                   | every access token of the service becomes expired (needs a refresh)                                                                                                                                                                                                                                                                         |
| `POST /github/push` `{files:{path: content or null}, message?, branch?, url?, secret?}`                             | someone else commits on GitHub; sends a signed `push` webhook to `url` (or `GITHUB_WEBHOOK_URL`)                                                                                                                                                                                                                                            |
| `POST /github/uninstall` `{url?, secret?, id?}`                                                                     | sends `installation` `deleted`; token requests then fail with 404                                                                                                                                                                                                                                                                           |
| `POST /github/suspend` `{url?, secret?, id?, suspended?}`                                                           | sends `installation` `suspend` (or `unsuspend` with `suspended: false`); token requests fail with 403 while suspended                                                                                                                                                                                                                       |
| `POST /github/installations` `{id, login, type?, repositories?, userAccess?}`                                       | another account installs the App; the install page returns with it from now on. `userAccess: false`: the person signing in on GitHub cannot see it                                                                                                                                                                                          |
| `POST /github/webhook-config` `{url, secret}`                                                                       | also send a `push` when the Studio itself moves a ref (`url: null` stops)                                                                                                                                                                                                                                                                   |
| `GET /github/files[?branch=]`                                                                                       | head sha and every file's text                                                                                                                                                                                                                                                                                                              |
| `POST /github/manifest-codes/expire`                                                                                | makes every pending App manifest code older than one hour (the next conversion gets 404)                                                                                                                                                                                                                                                    |

Webhook secret defaults to `GITHUB_WEBHOOK_SECRET` (compose: `mock-webhook-secret`; test compose: `test-only-webhook-secret`).
Faults are not applied to `/control` or `/health`.

## OAuth

Authorize URLs approve at once and redirect with `code` and `state`; add `mock_outcome=denied` to simulate Cancel. Token endpoints check redirect URI (and PKCE for X).

## GitHub installations and user sign-in

The seed has one installation, 1001 on `example-org`. `GET /github/app/installations/:id` (App JWT) and `GET /github/user/installations` (user token) describe them. `/github-web/login/oauth/authorize` and `/github-web/login/oauth/access_token` give a user token; add `mock_outcome=denied` to the first to simulate Cancel. Repositories of every installation share the one seeded Git store.

## GitHub App manifest flow

`POST /github-web/settings/apps/new` (and `/github-web/organizations/<org>/settings/apps/new`) takes the form field `manifest`, keeps it under a one time code and redirects to the manifest's `redirect_url` with `code` and the `state` from the query. `POST /github/app-manifests/<code>/conversions` returns the App (id 12345, slug from the manifest name, client id and secret, webhook secret, a throwaway private key) once; a reused, unknown or expired (one hour) code gets 404.
