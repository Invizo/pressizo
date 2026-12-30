# Owner actions

Everything the build could not do for you because it needs your accounts, your DNS or your secrets. Nothing here was done, pushed or deployed. The Studio points to the sections below from every "not set up" state (GitHub, a network, blog traffic).

Order that works: environment values, DNS, Coolify, SMTP, GitHub App, first sign-in, network developer apps, Cloudflare token. The step-by-step deployment lives in [deploy-coolify.md](deploy-coolify.md); this file is the list of decisions and checks, with where each one is detailed.

- [ ] Environment values (below)
- [ ] DNS for studio.example.com
- [ ] Coolify application and services
- [ ] SMTP and the mail records
- [ ] The GitHub App
- [ ] Network developer apps and their reviews
- [ ] Cloudflare Web Analytics token and the dataset check
- [ ] AI writing help: pick the model for covers (optional)
- [ ] Decide about key rotation
- [ ] Look at the zlib finding when the base image changes
- [ ] Live smoke test on test accounts
- [ ] Choose the commit co-author email policy

## Environment values

Set these in Coolify (all variables are in `.env.example`; `compose.prod.yaml` passes each one to `web` and `worker`).

| Variable                                               | What you do                                                                                                                                                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENCRYPTION_KEY`                                       | Generate on your own machine: `openssl rand -base64 32`. Keep a copy in your password manager. Losing it makes every saved network token unreadable and every account must be connected again. |
| `AUTH_SECRET`                                          | `openssl rand -hex 32`. Changing it signs everyone out.                                                                                                                                        |
| `OWNER_EMAIL`                                          | The address of the first Owner (your own). Production refuses to start without it. The Owner is created from it on an empty database.                                                          |
| `TRUST_PROXY`                                          | `true` behind Coolify's proxy (already the default in `compose.prod.yaml`). It turns on the per-address rate limits and HSTS. Never `true` on a server reachable without the proxy.            |
| `APP_URL`                                              | `https://studio.example.com`.                                                                                                                                                                  |
| `DATABASE_URL`, `S3_*`                                 | Your Postgres 17 and S3 storage, or the bundled ones (see deploy-coolify.md, section 2).                                                                                                       |
| `SMTP_*`, `MAIL_FROM`                                  | See "SMTP and the mail records".                                                                                                                                                               |
| `GITHUB_*` (optional)                                  | See "Setup values kept in the Studio" and "The GitHub App".                                                                                                                                    |
| `X_*`, `LINKEDIN_*`, `META_*`, `THREADS_*`, `GOOGLE_*` | Optional client values: see "Setup values kept in the Studio" and "Network developer apps".                                                                                                    |
| `AI_MODEL`, the `*_API_URL` of the AI providers        | All optional. See "AI writing help".                                                                                                                                                           |
| `CLOUDFLARE_*`                                         | See "Cloudflare Web Analytics".                                                                                                                                                                |
| `WORKSPACE_TIME_ZONE`                                  | Optional. Choose the time zone in the Studio, under Settings.                                                                                                                                  |

Full table with defaults: deploy-coolify.md, section 3. Never put `LIVE_*` variables in Coolify.

## Setup values kept in the Studio

GitHub and the social networks no longer need environment values. An Owner enters them in the Studio (Integrations for GitHub, Accounts for each network) and the Studio keeps them encrypted in its database, sealed with `ENCRYPTION_KEY`. Only the Owner role can do this (the "Set up connections" permission, which cannot be given to any other role), and every change is in the activity log with who and when, never the value.

- **Environment wins.** For each group (GitHub App, X, LinkedIn, Meta, Threads, Google) a complete set of environment values is used and the stored values are ignored; the setup page then says "Set by the server". A partly filled group in the environment is not used: the stored values apply. With nothing set the feature says "not set up".
- **Secrets never leave the server.** Pages show whether a value is set and when it changed, and a secret only as "Saved".
- **Keep `ENCRYPTION_KEY`.** If it is lost or changed, stored values cannot be opened. The Studio then treats that group as not set up and asks the Owner to enter it again; connected accounts show "Reconnect needed".
- **Clearing a network's setup** makes it "not set up" again. Accounts already connected stay listed and show "Reconnect needed" once their token must be refreshed.
- Values already set in Coolify keep working. To move to the Studio, enter them there and then remove them from Coolify.

## DNS for studio.example.com

Add an `A` record (and `AAAA` if the server has IPv6) for `studio.example.com` to the Coolify server. Coolify requests the TLS certificate once the name resolves. Behind Cloudflare use "DNS only" until the certificate exists. Details: deploy-coolify.md, section 1.

## Coolify application and services

Create the application from this repository with `compose.prod.yaml`, set the environment, deploy, and check `https://studio.example.com/api/health/ready`. The `migrate` step must exit 0 before `web` and `worker` start. Details: deploy-coolify.md, sections 2 and 8. Also copy the nightly backups off the server (section 9 and [backup-restore.md](backup-restore.md)).

## SMTP and the mail records

Sign-in codes are sent by email, so nobody can sign in until this works. Create SMTP credentials at your mail provider and set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM` (for example `Pressizo <studio@your-domain.example>`). Add the SPF, DKIM and DMARC records your provider gives you for the sending domain. Details: deploy-coolify.md, section 4.

## The GitHub App

The simple route needs no keys copied: sign in as an Owner, open Integrations, choose GitHub under "Where to store post data" and press **Connect with GitHub**. There is nothing to fill in.

GitHub can let a tool into a repository only through an App, so the first time it asks you to create one for this Studio, on the account you are signed in with. Keep the suggested name and press **Create GitHub App**. That account manages the App on GitHub and can change or delete it there. It does not limit where the blog is saved: the next page offers your organizations too, and others can be added later. If a company should own the App, move it on GitHub afterwards (App settings, Advanced, Transfer ownership).

The Studio receives the App's id, key and webhook secret and stores them encrypted, so `ENCRYPTION_KEY` must be set and kept. GitHub then opens its list of your organizations and accounts. Choose one and the repositories the Studio may use, sign in on GitHub when it asks, and pick the repository and branch back in the Studio. From then on **Connect with GitHub** opens that list directly and asks nothing; **Manage accounts** in the repository picker does the same. The App asks only for Contents read and write and the push event. The Studio uses an account only with an Owner's approval. An Owner who chooses the account on GitHub has approved it with that; an account an Admin adds waits for an Owner. If the App was installed directly on GitHub, **Find accounts that already have the App** lists the accounts you can access, and an Owner approves each one. Finish within one hour of going to GitHub: after that GitHub refuses the code, nothing is saved and the button is offered again.

On a local address (localhost) GitHub cannot reach the Studio, so the App is created without a webhook and changes made directly on GitHub appear after **Refresh apps and posts**. To get a webhook on a local address, set up a Cloudflare tunnel once ([run-locally.md](run-locally.md)) and keep `tools/studio.sh up --webhook-only` running. It lets only the webhook address through. While it is stopped, GitHub's events do not arrive; choose **Refresh apps and posts** to catch up.

Optional, for people who prefer server settings: set `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` (creation steps and URLs: deploy-coolify.md, section 5). When the first four are present Integrations says "Set by the server", hides the button and uses them instead of any stored setup. Without the client ID and secret a connected repository keeps working, but no GitHub account can be added. Until one of the two routes is done, Integrations says GitHub is not set up and posts cannot be saved. An Owner can remove a stored setup on Integrations after disconnecting the repository; this also forgets the approved accounts and does not delete the App on GitHub. An App created before December 2026 is private: to install it on another account, make it public in its settings on GitHub (Advanced, Make public). If the encryption key changes, the saved setup cannot be read: Integrations says so and offers **Connect with GitHub** again.

## Network developer apps

You make one developer app per network you want, then enter its values in the Studio: open Accounts, choose Set up <network> beside its name, follow the steps, register the callback address shown (it has a copy button) and save the client id and secret. They are stored encrypted, and the network becomes connectable at once, with no restart and no environment change. Facebook and Instagram share one Meta app, so saving it once covers both. Bluesky and Threads are hidden for now (decision 205), so the Accounts page shows no card for them.

Only the Owner role can set networks up. Other members see "Ask an Owner to set up <network>" and can still connect accounts of networks that are set up.

The environment variables stay as an optional override. If a network's client id and secret are both set on the server, the server's values win and the form says "Set by the server". Per-network steps, scopes and variables: [X](networks/x.md), [LinkedIn](networks/linkedin.md), [Facebook](networks/facebook.md), [Instagram](networks/instagram.md), [Threads](networks/threads.md), [YouTube](networks/youtube.md), [Bluesky](networks/bluesky.md). The pages the guides were checked against are listed in [network-setup-sources.md](network-setup-sources.md). Until a network is set up, its card says "Set up needed".

Reviews that only you can request, and that take time. None of the networks' pages give a processing time, so plan for days, not hours:

| Network                             | Review                                                                                                                                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facebook, Instagram, Threads (Meta) | App Review for the publishing permissions. Until it passes, only people with a role on the app can connect.                                                                                                       |
| LinkedIn                            | Share on LinkedIn is self-service. Company pages need the Community Management API, which LinkedIn grants after an application.                                                                                   |
| YouTube (Google)                    | OAuth app verification to leave Testing mode (seven-day token expiry while in Testing), and a YouTube API compliance audit (videos from an unaudited project are locked to private, and the API does not say so). |
| X                                   | No review; access depends on the plan chosen in the developer portal.                                                                                                                                             |
| Bluesky                             | None. Members enter a handle and an app password.                                                                                                                                                                 |

## Cloudflare Web Analytics

Blog traffic on Home needs `CLOUDFLARE_API_TOKEN` (Account Analytics, read), `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_WEB_ANALYTICS_SITE_TAG`. Without them Home says "Blog traffic is not connected". Settings: [analytics.md](analytics.md).

One check only you can do: the dataset name `rumPageloadEventsAdaptiveGroups` used for page views was taken from Cloudflare's documentation and has never run against a real account (decision 104). After setting the token, open Home with the 30-day filter. If it shows "Blog traffic could not be loaded" with a message from Cloudflare naming the dataset or a field, the query needs adjusting; tell the next person who works on the code. Social figures do not depend on this.

## AI writing help

Optional. It adds Draft, Rewrite and Shorten to the composer and the blog editor for roles that have "Use AI writing help" (Owner, Admin, Editor, Writer and Social manager start with it; change that under Team, Roles).

- **Connect it once for the team.** Pick a provider on your Settings page (Claude from Anthropic, ChatGPT from OpenAI, DeepSeek, GLM from Z.ai, Command Code or OpenRouter), create a key there and connect it with "Share with the team" on. Everybody whose role has "Use AI writing help" then writes with it and sees nothing to set up. The provider bills the account the key belongs to for what the team writes. A ChatGPT or Claude subscription does not include API use, and Command Code's Go plan has no API access.
- **Who may connect is a permission.** "Connect AI providers" starts with Owner and Admin; give it to other roles under Team, Roles. Whoever has it can also connect their own key, shared or not, and writes with that one. When several people share a key, the one of an Owner counts first. A shared key stops counting when its person is suspended or their role loses the permission.
- **Keys stay secret.** The Studio checks a key once, stores it encrypted and from then on shows it to its own person only, as dots and its last four characters.
- **Pick the model.** The model menu stands in the writing help itself, in the composer, the blog editor and "Draft with AI" on the plan. The person who shares a key picks the model for the team there; until then nobody else can write with that key. The menu lists the models of every provider you have a key for; GLM publishes no list, so its id is typed. Without a model, Send is off. `AI_MODEL` in the environment fixes OpenAI's model for everyone.
- **After the update that brought this**, keys that active Owners had connected are shared with the team. Turn "Share with the team" off in Settings if yours should not be. Keys of everybody else stay their own.
- **Covers made with AI.** "Make with AI" in the blog editor's Cover image card needs a key for OpenAI or OpenRouter and a picture model, which you pick in Settings, section "Picture model for covers". Each picture is charged to the account the key belongs to: the person's own, or the one shared with the team. It also needs "Upload files". The first real picture with a real key, per provider, is a check the build could not make.
- **Provider addresses** (`ANTHROPIC_API_URL`, `OPENAI_API_URL`, `DEEPSEEK_API_URL`, `ZAI_API_URL`, `COMMANDCODE_API_URL`, `OPENROUTER_API_URL`) default to each provider's own API. Nobody can enter an address in the Studio.
- **What leaves the Studio.** Only the text the person selected (or the field they pressed the button in) and the instruction, after they have seen both and pressed Send. Nothing is sent while typing, on autosave or when a page opens. Suggestions are never saved or published by themselves.
- **To switch it off** for a role, clear "Use AI writing help" under Team, Roles. The server then refuses that role's requests even if a key is stored. To stop the team from writing with your key, turn "Share with the team" off. A person can still remove their own stored key.
- **Not verified here:** request and answer formats were written from each provider's public documentation (docs/ai-writing.md) and tested against local mocks only. The first real suggestion with a real key, per provider, is the check the build could not make.

## Decide about key rotation

The code can read tokens written with an older key (`ENCRYPTION_KEY_PREVIOUS`, `ENCRYPTION_KEY_VERSION`) and has `needsRotation` to tell which rows are old, but nothing calls it yet: re-encrypting stored tokens under a new key is not built. Until it is, changing `ENCRYPTION_KEY` without keeping the old key as `ENCRYPTION_KEY_PREVIOUS` loses the saved tokens, and keeping the old key forever defeats the rotation. If you need to rotate, ask for the re-encryption job first.

## Look at the zlib finding when the base image changes

The Trivy scan of the images has one critical finding with no fix: zlib `CVE-2023-45853` in the Debian 12 base layer (marked will-not-fix by Debian; it concerns the minizip helper that Node does not use). It is shown in the CI summary and is not gated. Check it again each time you update the base image digest.

## Live smoke test

`pnpm test:live` reports skipped unless `LIVE_*` variables are set. To run it, use your own shell and test accounts only, never Coolify: `LIVE_X_ACCESS_TOKEN` with `LIVE_X_USER_ID` and `LIVE_X_HANDLE`, `LIVE_LINKEDIN_ACCESS_TOKEN` with `LIVE_LINKEDIN_AUTHOR_URN`, `LIVE_BLUESKY_HANDLE` with `LIVE_BLUESKY_APP_PASSWORD`, `LIVE_FACEBOOK_PAGE_ID` with `LIVE_FACEBOOK_PAGE_TOKEN`, `LIVE_INSTAGRAM_ACCOUNT_ID` with `LIVE_INSTAGRAM_PAGE_TOKEN`, `LIVE_THREADS_USER_ID` with `LIVE_THREADS_ACCESS_TOKEN`, `LIVE_YOUTUBE_CHANNEL_ID` with `LIVE_YOUTUBE_ACCESS_TOKEN` and `LIVE_YOUTUBE_VIDEO_FILE`. Each network runs only when its variables are all present. It posts, reads back and deletes one test post per network.

## Choose the commit co-author email policy

Every commit the Studio makes to the store repository ends with a `Co-authored-by` line for the member who saved it, using the email they sign in with. If the store repository is public, those addresses become public. GitHub offers a private "noreply" address per account (`<id>+<username>@users.noreply.github.com`). Choosing it per member is not built: the Studio always uses the sign-in address. Decide whether that is acceptable for your members, or ask for a per-member commit address setting before the repository is made public.
