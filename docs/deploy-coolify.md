# Deploy Pressizo on Coolify

This takes you from an empty Coolify server to a signed-in Studio at an address of your own. This guide writes
`studio.example.com` and `example.com`; use your own names everywhere. The Studio is built from this repository with `compose.prod.yaml`: `web` (Next.js), `worker` (publishing, metrics, backups) and `migrate` (a one-shot step
that must succeed before the others start). Postgres and S3 storage are either managed services or the optional services
inside the same file.

## The short way: ready-made images

`compose.coolify.yaml` runs the published images with a database and a storage of their own. Nothing is built on the server,
and Coolify makes every key and password itself.

1. **DNS.** Point two names at your server, for example `studio.example.com` and `studio-files.example.com`. Browsers and the
   networks load pictures and videos from the second one, through signed links that end. Behind Cloudflare, keep both one level
   below your domain, because the free certificate covers one level.
2. **Resource.** In Coolify add a resource from the public repository, build pack **Docker Compose**, Docker Compose location
   `/compose.coolify.yaml`.
3. **Domains.** `web` gets `https://studio.example.com:3000`, `s3` gets `https://studio-files.example.com:9000`. The number
   names the port inside; people open the address without it. `migrate`, `worker` and `postgres` get none.
4. **Values.** Enter `OWNER_EMAIL`, `MAIL_FROM`, `SMTP_HOST`, `SMTP_USER` and `SMTP_PASSWORD`. Section 4 has the mail records.
5. **Deploy**, then open `https://studio.example.com/api/health/ready`. It names what does not answer.
6. **Keep two values.** Copy `SERVICE_REALBASE64_ENCRYPTION` and `SERVICE_HEX_64_AUTH` from Coolify into your password manager.
   Without the first, nobody can open the saved network tokens again, in a backup either.
7. **First sign-in.** Enter `OWNER_EMAIL` and the code from the email, then choose the time zone in Settings.

`PRESSIZO_VERSION` picks a version, for example `0.1.0`; without it the newest release runs. To update, deploy again. Sections 4
to 10 apply here too. Do not change the generated passwords later: the database keeps the first one.

### Updating by itself

Coolify's own "Auto Deploy" follows a push, which is too early here: the images of a release are ready some minutes after it.
The workflow `.github/workflows/image.yml` therefore asks Coolify to deploy once they are published, for a version tag only.
Set it up once, in the GitHub repository that builds the images:

1. In Coolify, switch on API access under Settings, Advanced. Then make a token under Keys & Tokens, API Tokens, with the
   **deploy** permission and no other.
2. Open the Pressizo resource, Webhooks, and copy the **Deploy Webhook** address. GitHub must be able to reach it.
3. In GitHub, under Settings, Secrets and variables, Actions, add the secrets `COOLIFY_WEBHOOK` and `COOLIFY_TOKEN`.
4. Leave `PRESSIZO_VERSION` empty in Coolify. With a version in it, that version stays.

Without the two secrets the step does nothing. A release then changes the database without anybody watching, so switch on
backups first (section 9). If Coolify refuses, the job "deploy" fails in GitHub and can be run again.

### A database of its own

With `compose.coolify.yaml` the database runs inside the Pressizo resource. With `compose.coolify-own-database.yaml` it is a
resource of its own in Coolify, with its own page, logs, restarts and backups, and deploying Pressizo does not touch it. The
website, the worker and the storage stay together in one resource: website and worker must always run the same version, and
they share the backups folder.

**A new Studio:** create the database first (step 2 below), then follow the short way with the Docker Compose location
`/compose.coolify-own-database.yaml` and enter `DATABASE_URL` with the other values.

**A Studio that is running already.** Choose a quiet hour with nothing scheduled: what is written after the backup in step 3
does not come along.

1. **Update first.** Both files must run the same version, 0.1.4 or newer. Copy `SERVICE_PASSWORD_64_POSTGRES`,
   `SERVICE_REALBASE64_ENCRYPTION` and `SERVICE_HEX_64_AUTH` from Coolify into your password manager.
2. **Create the database.** In the same Coolify project add a resource, PostgreSQL, **version 17**, on the same server and the
   same destination (`coolify`). Start it and copy its internal Postgres URL. Do not make it public. A newer version than 17 does
   not work, because the backup tools in the image are for 17.
3. **Back up.** In Pressizo open Settings, Backup, press "Back up now", wait for "Success", and download the file as well.
4. **Switch.** In the Pressizo resource set `DATABASE_URL` to the URL from step 2, change the Docker Compose location to
   `/compose.coolify-own-database.yaml`, load the file again, check that `web` and `s3` still have their domains, and deploy.
   Never delete the resource: its volumes hold the uploaded files, the backups and the old database.
5. **Bring the data over.** The Studio is empty now. Sign in with `OWNER_EMAIL`, open Settings, Backup, "Import backup", choose
   the backup of step 3 from the files on the server, and type RESTORE. Everybody signs in again afterwards.
6. **Check.** Posts, Calendar, Files and Accounts show what they did before, and `/api/health/ready` says that the database
   answers. Then switch on backups for the new database in Coolify, if you want them besides those of Pressizo.

**Back to the old database:** set the Docker Compose location to `/compose.coolify.yaml`, load it and deploy. The old database is
still in its volume, as it was in step 4. Keep that volume for some weeks, and leave "Delete unused volumes" off in the cleanup
settings of the server until then.

The rest of this guide builds the images from the repository with `compose.prod.yaml` and lets you choose the database and the
storage.

Nothing in this guide is done by the build. Every step marked **owner** needs your accounts, your DNS or your secrets.

## Before you update a running Studio (owner)

- [ ] **Time zone.** Nothing to set in Coolify. A Studio without `WORKSPACE_TIME_ZONE` used `Europe/Berlin` until 25 December 2026. After the update it asks an Owner on every page which zone to use, with one click for the zone of their computer.
      Posts that are scheduled already keep their moment; nothing new can be scheduled until a zone is chosen.
- [ ] **BLOG_BASE_URL** may stay empty: the address comes from the site setup on Integrations. A value here wins over it.

## Steps only the owner can do

Work through this list once. Each item points to the section with the details.

- [ ] **DNS.** Point `studio.example.com` at the Coolify server, and add the mail records (SPF, DKIM, DMARC) for the sending domain. Section 1 and 4.
- [ ] **SMTP.** Choose a mail provider, create SMTP credentials, set `SMTP_*` and `MAIL_FROM`. Sign-in codes are sent by email, and the Owner has no password at first, so nobody can sign in without it. Section 4.
- [ ] **ENCRYPTION_KEY and AUTH_SECRET.** Generate them, store them in your password manager and in Coolify. Losing `ENCRYPTION_KEY` loses every saved network token. Section 3.
- [ ] **TRUST_PROXY=true.** Already the default in `compose.prod.yaml`; confirm it is not overridden. It turns on HSTS and the per-address rate limits. Section 3.
- [ ] **GitHub App.** Once the Studio runs, press Connect with GitHub on Integrations and say where the repository is: your organization or your own GitHub account. Creating it by hand and copying its values into Coolify is optional. Section 5.
- [ ] **Network developer apps.** Create one developer app per network you want (X, LinkedIn, Meta for Facebook and Instagram, Threads, Google for YouTube; Bluesky needs none) and register the redirect URLs. Some need a review that only you can request. Section 6.
- [ ] **Cloudflare Web Analytics token** (optional, for blog traffic on Home). Section 7.
- [ ] **A storage for the backups at another provider**, under Settings, Backup. Section 9.
- [ ] **First sign-in.** Use `OWNER_EMAIL`. Section 8.

## 1. DNS (owner)

Create an `A` record (and `AAAA` if the server has IPv6) for `studio.example.com` pointing at the Coolify server's public address.
Coolify's proxy requests the TLS certificate once the name resolves. If the domain is behind Cloudflare, use "DNS only" until
the certificate is issued, then "Proxied" with SSL mode "Full (strict)". Check with `dig +short studio.example.com`.

## 2. Create the application in Coolify (owner)

1. In Coolify create a Project and an Environment (for example "Production").
2. Add a resource: Public or Private Repository (use a GitHub deploy key or Coolify's GitHub App for a private repository).
   Select this repository and the branch you deploy from.
3. Build pack: **Docker Compose**. Docker Compose location: `/compose.prod.yaml`.
4. After loading, open the `web` service and set its domain to `https://studio.example.com` with port `3000`. Leave `worker` and
   `migrate` without a domain.
5. Postgres and storage:
   - Managed (recommended): create a Postgres 17 database in Coolify (or elsewhere) and an S3 bucket at your provider. Put their
     addresses in `DATABASE_URL` and `S3_*`. Leave the compose profiles off.
   - Inside this stack: add `COMPOSE_PROFILES=bundled-db,bundled-storage` to the environment, set `POSTGRES_PASSWORD`, use
     `DATABASE_URL=postgres://studio:<password>@postgres:5432/studio` and `S3_ENDPOINT=http://s3:9000`. The storage service is not
     published, so `S3_PUBLIC_ENDPOINT` must be a public address you route to it (signed file links use it).
   - With the Studio on `https://`, the address browsers use for storage must start with `https://` too. A browser does not load
     pictures and videos from an `http://` address on an `https://` page.
6. Enable "Connect to predefined network" only if Coolify asks for it. Do not publish any port: Coolify's proxy reaches `web:3000`.
7. Health: the compose file declares a health check for every service. Coolify waits for `web` to be healthy before it
   switches traffic, and keeps the old containers when `migrate` fails.

## 3. Environment values (owner)

Enter these in Coolify's Environment Variables screen. Required ones stop the deploy with a message when they are missing. All
placeholders below are examples; use your own values.

Generate the secrets on your own machine:

```sh
openssl rand -base64 32   # ENCRYPTION_KEY
openssl rand -hex 32      # AUTH_SECRET
```

| Variable                                                                             | Required                   | What to set                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                           | fixed                      | Set by `compose.prod.yaml` to `production`. Do not change it.                                                                                                                                                                                                                                                                                        |
| `APP_URL`                                                                            | yes                        | `https://studio.example.com`. Used in emails, redirect URLs and the same-origin check.                                                                                                                                                                                                                                                               |
| `WEBHOOK_BASE_URL`                                                                   | no                         | Leave empty: GitHub sends webhooks to `APP_URL`. Only for a Studio on a local address that has a separate public https address for webhooks.                                                                                                                                                                                                         |
| `DATABASE_URL`                                                                       | yes                        | Postgres 17 connection string.                                                                                                                                                                                                                                                                                                                       |
| `OWNER_EMAIL`                                                                        | yes                        | Address of the first Owner. Production refuses to start without it.                                                                                                                                                                                                                                                                                  |
| `OWNER_NAME`                                                                         | no                         | Name shown for the Owner until they change it. Default `Owner`.                                                                                                                                                                                                                                                                                      |
| `ENCRYPTION_KEY`                                                                     | yes                        | 32 random bytes, base64. Encrypts stored network tokens. Keep a copy outside Coolify.                                                                                                                                                                                                                                                                |
| `ENCRYPTION_KEY_VERSION`                                                             | no                         | Number of the current key, default `1`. Raise it when you rotate.                                                                                                                                                                                                                                                                                    |
| `ENCRYPTION_KEY_PREVIOUS`                                                            | no                         | The old key (base64, no prefix) while rotating. It is read as version `ENCRYPTION_KEY_VERSION` minus one.                                                                                                                                                                                                                                            |
| `AUTH_SECRET`                                                                        | yes                        | At least 32 random characters. Hashes sign-in codes, sessions and invite links. Changing it signs everyone out.                                                                                                                                                                                                                                      |
| `WORKSPACE_TIME_ZONE`                                                                | no                         | The time zone the Studio starts with, for example `Europe/Berlin`. An Owner chooses it in Settings, and that choice wins.                                                                                                                                                                                                                            |
| `SOURCE_CODE_URL`                                                                    | no                         | Address of the source code, linked on Settings. Enter your own if you changed the code; empty means the public repository.                                                                                                                                                                                                                           |
| `LOG_LEVEL`                                                                          | no                         | `debug`, `info`, `warn` or `error`. Default `info`. Logs are JSON lines with a request ID; tokens, codes, cookies and addresses are removed.                                                                                                                                                                                                         |
| `TRUST_PROXY`                                                                        | no                         | `true` in production (the default in `compose.prod.yaml`). Coolify's proxy sets `X-Forwarded-For`; with `true` the Studio reads the client address from it and sends HSTS. With `false` per-address limits are skipped and no HSTS is sent. Never set `true` when the web port is reachable without the proxy.                                       |
| `CLIENT_IP_HEADER`                                                                   | no                         | Empty unless a service such as Cloudflare stands in front of Coolify's proxy. Then the header that names the visitor, for example `cf-connecting-ip`, so that limits count each visitor and not the service. Counts only with `TRUST_PROXY=true`. The server must then take traffic from that service alone, otherwise anybody can write the header. |
| `SMTP_HOST`                                                                          | yes                        | Your mail provider's SMTP host.                                                                                                                                                                                                                                                                                                                      |
| `SMTP_PORT`                                                                          | no                         | `587` (STARTTLS, default) or `465`.                                                                                                                                                                                                                                                                                                                  |
| `SMTP_SECURE`                                                                        | no                         | `true` for port 465, otherwise `false`.                                                                                                                                                                                                                                                                                                              |
| `SMTP_USER`                                                                          | no                         | SMTP user name.                                                                                                                                                                                                                                                                                                                                      |
| `SMTP_PASSWORD`                                                                      | no                         | SMTP password.                                                                                                                                                                                                                                                                                                                                       |
| `MAIL_FROM`                                                                          | yes                        | Sender shown on codes and invites, for example `Pressizo <studio@example.com>`. The domain must be the one you set SPF and DKIM for.                                                                                                                                                                                                                 |
| `S3_ENDPOINT`                                                                        | yes                        | S3 API address the servers use.                                                                                                                                                                                                                                                                                                                      |
| `S3_PUBLIC_ENDPOINT`                                                                 | no                         | Address browsers and networks use for signed file links. Defaults to `S3_ENDPOINT`; set it when the internal address is not reachable from outside.                                                                                                                                                                                                  |
| `S3_REGION`                                                                          | no                         | Default `us-east-1`.                                                                                                                                                                                                                                                                                                                                 |
| `S3_BUCKET`                                                                          | yes                        | Bucket name. The Studio creates it on first use when the key may.                                                                                                                                                                                                                                                                                    |
| `S3_ACCESS_KEY_ID`                                                                   | yes                        | Access key for that bucket only.                                                                                                                                                                                                                                                                                                                     |
| `S3_SECRET_ACCESS_KEY`                                                               | yes                        | Its secret.                                                                                                                                                                                                                                                                                                                                          |
| `S3_FORCE_PATH_STYLE`                                                                | no                         | `true` for MinIO-style and RustFS servers (default), `false` for AWS S3.                                                                                                                                                                                                                                                                             |
| `GITHUB_APP_ID`                                                                      | for blog                   | From section 5.                                                                                                                                                                                                                                                                                                                                      |
| `GITHUB_APP_SLUG`                                                                    | for blog                   | The App's URL name, used for the install link.                                                                                                                                                                                                                                                                                                       |
| `GITHUB_APP_PRIVATE_KEY`                                                             | for blog                   | The App's PEM key on one line with `\n` for line breaks.                                                                                                                                                                                                                                                                                             |
| `GITHUB_WEBHOOK_SECRET`                                                              | for blog                   | The webhook secret you set on the App.                                                                                                                                                                                                                                                                                                               |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`                                   | for blog                   | From section 5. The Studio checks with them that a person has access to an installation.                                                                                                                                                                                                                                                             |
| `GITHUB_API_URL`                                                                     | no                         | Leave at `https://api.github.com`. A local address stops the start.                                                                                                                                                                                                                                                                                  |
| `GITHUB_WEB_URL`                                                                     | no                         | Leave at `https://github.com`.                                                                                                                                                                                                                                                                                                                       |
| `GITHUB_TOKEN_URL`                                                                   | no                         | Leave empty. A local address stops the start.                                                                                                                                                                                                                                                                                                        |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`                                                     | for X                      | From the X developer app. Empty switches X off.                                                                                                                                                                                                                                                                                                      |
| `X_API_URL`, `X_AUTH_URL`                                                            | no                         | Leave at the defaults; only the mock changes them.                                                                                                                                                                                                                                                                                                   |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`                                       | for LinkedIn               | From the LinkedIn developer app.                                                                                                                                                                                                                                                                                                                     |
| `LINKEDIN_ACCESS`                                                                    | no                         | What the LinkedIn app set here can do: `profile` (default) or `pages`. See `docs/networks/linkedin.md`.                                                                                                                                                                                                                                              |
| `LINKEDIN_API_URL`, `LINKEDIN_AUTH_URL`                                              | no                         | Defaults.                                                                                                                                                                                                                                                                                                                                            |
| `LINKEDIN_VERSION`                                                                   | no                         | API version header, `YYYYMM`. Default `202611`.                                                                                                                                                                                                                                                                                                      |
| `FIRST_COMMENT_NETWORKS`                                                             | no                         | Networks that may add a first comment besides X, LinkedIn and Bluesky: any of `facebook,instagram,threads,youtube`. First add the permission to the developer app (see `docs/networks/`), then set this, then connect the accounts again.                                                                                                            |
| `BLUESKY_SERVICE_URL`                                                                | no                         | Default `https://bsky.social`.                                                                                                                                                                                                                                                                                                                       |
| `BLUESKY_ENABLED`                                                                    | no                         | `true` offers Bluesky (handle and app password are entered on the Accounts page).                                                                                                                                                                                                                                                                    |
| `META_APP_ID`, `META_APP_SECRET`                                                     | for Facebook and Instagram | One Meta app covers both.                                                                                                                                                                                                                                                                                                                            |
| `META_GRAPH_URL`, `META_AUTH_URL`                                                    | no                         | Defaults.                                                                                                                                                                                                                                                                                                                                            |
| `META_GRAPH_VERSION`                                                                 | no                         | Default `v27.0`.                                                                                                                                                                                                                                                                                                                                     |
| `THREADS_APP_ID`, `THREADS_APP_SECRET`                                               | for Threads                | From the Threads use case of a Meta app.                                                                                                                                                                                                                                                                                                             |
| `THREADS_API_URL`, `THREADS_AUTH_URL`                                                | no                         | Defaults.                                                                                                                                                                                                                                                                                                                                            |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                           | for YouTube                | From a Google Cloud OAuth client.                                                                                                                                                                                                                                                                                                                    |
| `YOUTUBE_API_URL`, `YOUTUBE_UPLOAD_URL`, `GOOGLE_AUTH_URL`, `GOOGLE_TOKEN_URL`       | no                         | Defaults.                                                                                                                                                                                                                                                                                                                                            |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WEB_ANALYTICS_SITE_TAG` | optional                   | Blog traffic on Home, section 7. Empty shows "not connected".                                                                                                                                                                                                                                                                                        |
| `CLOUDFLARE_API_URL`                                                                 | no                         | Default `https://api.cloudflare.com`.                                                                                                                                                                                                                                                                                                                |
| `BLOG_BASE_URL`                                                                      | no                         | Address of your site. Empty: the address from the site setup on Integrations. A value here wins over it.                                                                                                                                                                                                                                             |
| `ANTHROPIC_API_URL`                                                                  | no                         | Default `https://api.anthropic.com/v1`. Where AI writing help sends text for that provider; leave it.                                                                                                                                                                                                                                                |
| `OPENAI_API_URL`                                                                     | no                         | Default `https://api.openai.com/v1`. Where AI writing help sends text for that provider; leave it.                                                                                                                                                                                                                                                   |
| `DEEPSEEK_API_URL`                                                                   | no                         | Default `https://api.deepseek.com`. Where AI writing help sends text for that provider; leave it.                                                                                                                                                                                                                                                    |
| `ZAI_API_URL`                                                                        | no                         | Default `https://api.z.ai/api/paas/v4`. Where AI writing help sends text for that provider; leave it.                                                                                                                                                                                                                                                |
| `COMMANDCODE_API_URL`                                                                | no                         | Default `https://api.commandcode.ai/provider/v1`. Where AI writing help sends text for that provider; leave it.                                                                                                                                                                                                                                      |
| `OPENROUTER_API_URL`                                                                 | no                         | Default `https://openrouter.ai/api/v1`. Where AI writing help sends text for that provider; leave it.                                                                                                                                                                                                                                                |
| `AI_MODEL`                                                                           | no                         | OpenAI's model for AI writing help. Empty lets each person choose their own in the writing help; a value here wins for everyone. The other providers' models are always each person's choice. Each person connects their own key on Settings (see owner-actions.md, "AI writing help").                                                              |
| `BACKUP_DIR`                                                                         | fixed                      | Set to `/backups` by `compose.prod.yaml` (a volume on the worker).                                                                                                                                                                                                                                                                                   |
| `BACKUP_RETENTION_DAYS`                                                              | no                         | Days to keep backups at the first start, default 30.                                                                                                                                                                                                                                                                                                 |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`                                  | bundled database only      | Only with the `bundled-db` profile.                                                                                                                                                                                                                                                                                                                  |
| `IMAGE_TAG`                                                                          | no                         | Tag for the built images, default `latest`.                                                                                                                                                                                                                                                                                                          |

`LIVE_*` variables (the live smoke test in `.env.example`) are for your own shell on a test account. Do not add them in Coolify.

The GitHub and network client variables above are all optional. An Owner can enter the same values in the Studio instead (Integrations
for GitHub, Accounts for each network); the Studio keeps them encrypted in its database with `ENCRYPTION_KEY`, so keep that key safe.
If a complete set of a group's variables is present here, it wins over what is stored and the Studio page says "Set by the server".
Details: [owner-actions.md](owner-actions.md), "Setup values kept in the Studio".

Network variables left empty are fine: an Owner then sets each network up on the Accounts page (Set up <network>), and the values are stored encrypted. A network variable that is set overrides the saved values, and the setup form says "Set by the server".

## 4. Email: SMTP, SPF, DKIM, DMARC (owner)

Sign-in codes, invites and the codes that confirm a new account or a new password are email. If they land in spam, nobody gets in, so set this up before the first sign-in.

1. Pick a provider that gives you SMTP credentials and DKIM signing for your own domain (for example the sending domain `example.com`).
2. Add the DNS records the provider shows:
   - **SPF**: a `TXT` record on the sending domain, `v=spf1 include:<provider's include> -all`. One SPF record per domain.
   - **DKIM**: the `TXT` or `CNAME` records the provider gives for its selector. Wait until the provider shows the domain as verified.
   - **DMARC**: a `TXT` record at `_dmarc.example.com`, start with `v=DMARC1; p=none; rua=mailto:dmarc@example.com`, read the
     reports for two weeks, then move to `p=quarantine`. Use a mailbox you read.
3. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM` (an address on that domain).
4. Check: after deploy, ask for a code (section 8) and look at the message headers for `spf=pass dkim=pass dmarc=pass`.

`/api/health/ready` reports `mail` as failed when the SMTP server cannot be reached.

## 5. GitHub App (owner)

The Studio commits blog posts to the store repository as a GitHub App, never with a personal token.

**Use the button first.** Once the Studio runs, an Owner opens Integrations, chooses GitHub for the posts, presses **Connect with GitHub**. GitHub asks once to create an App on the account the person is signed in with; after that it opens the page for choosing the account or organization and the store repository. An organization's owner may have to approve the installation. Who owns the App does not limit which accounts it can be connected to. The Studio asks GitHub for Contents read and write and the push event, makes the App installable on any account, and stores the App's values encrypted with `ENCRYPTION_KEY`. No key or secret is copied by hand. Finish within one hour of going to GitHub. The Studio's own address (`APP_URL`) must already be right: GitHub sends the browser back to `APP_URL/api/github/app/callback` and `APP_URL/api/github/callback`.

**Approve the account.** The App can be installed on a personal account or an organization, and on more than one. Anyone on GitHub can install a public App, so an installation counts for nothing by itself:

1. After the install GitHub asks you to sign in with the App. The Studio uses that sign-in once, to check that your GitHub account has access to the installation, and then gives the token back.
2. An Owner who chose the account on GitHub has approved it with that. An account that an Admin chose, or that was only found, shows "Waiting for approval" until an Owner chooses **Approve**. Until then the Studio lists none of its repositories and ignores its webhooks.
3. Pick the repository and branch. With several approved accounts, switch between them in the picker and search by name.

If the App was installed directly on GitHub, **Find accounts that already have the App** lists it, waiting for an Owner. **Connect with GitHub**, **Add another account or organization** and **Manage accounts** open GitHub's own page. An Owner can remove an approved account that is not in use. When the App is uninstalled on GitHub, the approval is deleted; when it is suspended, the approval stays and the connection comes back after it is unsuspended.

**Apps created before this change** are private: GitHub lets only the account that owns them install them. To use another account, open the App's settings on GitHub, **Advanced**, **Make public**. GitHub does not let you make it private again while another account has it installed. A repository that was connected before the update keeps working: the update approves its installation.

**Optional: set the values yourself.** Use this when you want the App created by hand or managed in the server settings. Values set in the environment win over a stored setup, and Integrations then says "Set by the server".

1. GitHub, Settings, Developer settings, GitHub Apps, **New GitHub App**, on the account or organisation that owns the store repository.
2. Name: for example `Pressizo`. Homepage URL: `https://studio.example.com`.
3. **Callback URL** and **Setup URL**: `https://studio.example.com/api/github/callback` for both. Tick "Redirect on update". Leave
   "Request user authorization (OAuth) during installation" off: with it on, GitHub does not take a Setup URL.
4. **Webhook**: Active. Webhook URL `https://studio.example.com/api/github/webhook`. Content type `application/json`. Set a long random
   webhook secret (`openssl rand -hex 32`) and use the same value as `GITHUB_WEBHOOK_SECRET`.
5. Repository permissions: **Contents: Read and write**. Metadata: Read-only (always on). Nothing else.
6. Subscribe to events: **Push**. (Installation and installation repositories events arrive without a subscription.)
7. Where can this App be installed: **Any account** to use it on more accounts than the one that owns it, otherwise **Only on
   this account**. Both are safe: the Studio uses an installation only after an Owner approved it.
8. Create the App. Note the **App ID** (`GITHUB_APP_ID`), the **slug** from its public link (`GITHUB_APP_SLUG`) and the
   **Client ID** (`GITHUB_APP_CLIENT_ID`). Generate a **client secret** (`GITHUB_APP_CLIENT_SECRET`).
9. Generate a private key. Put it in `GITHUB_APP_PRIVATE_KEY` on one line with `\n` instead of line breaks, for example
   `awk 'NF {printf "%s\\n", $0}' downloaded-key.pem`. Delete the downloaded file afterwards.
10. Redeploy. In the Studio, Integrations, **Connect with GitHub**, choose the organization and the store repository on GitHub, pick the repository and branch.

The Studio's webhook checks the signature before it reads anything, and ignores every installation that no Owner approved, even when the signature is valid.

## 6. Social network developer apps (owner)

One page per network lists the exact steps, scopes and review notes: [X](networks/x.md), [LinkedIn](networks/linkedin.md),
[Facebook](networks/facebook.md) and [Instagram](networks/instagram.md) (one Meta app), [Threads](networks/threads.md),
[YouTube](networks/youtube.md) and [Bluesky](networks/bluesky.md) (no developer app, a handle and an app password).

Every OAuth redirect URL has the same shape and must be registered exactly:

```
https://studio.example.com/api/accounts/callback/<network>
```

with `<network>` one of `x`, `linkedin`, `facebook`, `instagram`, `threads`, `youtube`. Facebook and Instagram share the Meta app, so
register both. Several networks need an app review (Meta, LinkedIn company pages, YouTube verification) that you request
and wait for; until it passes the network works only for the accounts listed as testers.

## 7. Cloudflare Web Analytics (owner, optional)

Home can show blog visits from Cloudflare Web Analytics. Create an API token with read access to Account Analytics, copy the
account id and the Web Analytics site tag of the blog, and set `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_WEB_ANALYTICS_SITE_TAG`. See [docs/analytics.md](analytics.md), which also notes the one query that still needs
checking against a real account.

## 8. First deploy and first sign-in

1. Press Deploy. Order of events: images build, `migrate` runs and exits with code 0, then `web` and `worker` start. If
   `migrate` fails the deploy stops and the previous version keeps running; read its log in Coolify.
2. Open `https://studio.example.com/api/health/ready`. Expect `{"ready":true,"checks":{"database":"ok","storage":"ok","mail":"ok"}}`.
   A failed check names which of the three is down. The Studio stays online while the mail server is down, so let your monitoring watch this address.
3. Open `https://studio.example.com`. Enter `OWNER_EMAIL`, press "Email me a code", enter the 6-digit code. The Owner exists
   because migrations create it from `OWNER_EMAIL` on an empty database.
4. If the email does not arrive, check spam, section 4, and the worker and web logs for `smtp`. As a last resort run on the
   server: `docker compose -f compose.prod.yaml exec worker pnpm studio:recovery-code` prints a one-time code (see the README).
5. Then: Integrations (connect GitHub), Accounts (connect networks), Team (invite people). Anyone who finds the address can create an account at `/register`. They see nothing until you let them in on Team; you get an email when someone waits.

Check the headers once: `curl -sI https://studio.example.com/sign-in` shows `strict-transport-security`, `content-security-policy` with
`frame-ancestors 'none'`, `x-content-type-options`, `referrer-policy`.

## 9. Backups (owner)

The worker backs up the database and the uploaded files once a day and keeps 30 days on the `backups` volume. Under Settings,
Backup, add an S3 storage at another provider, so that a lost server does not take the backups with it. Everything else,
also the way back on a new server, is in [backup-restore.md](backup-restore.md).

## 10. Updating and rolling back

- **Update:** push to the deployed branch (or press Deploy). Migrations run first; they are written to be backward compatible, so
  the previous version also runs on the new schema.
- **Roll back:** in Coolify redeploy the previous commit or image. Restore from backup only for data loss.
- **Rotate `ENCRYPTION_KEY`:** set the new key as `ENCRYPTION_KEY`, raise `ENCRYPTION_KEY_VERSION` by one, and put the old key in
  `ENCRYPTION_KEY_PREVIOUS`. Tokens sealed with the old key stay readable while it is set. The Studio does not re-encrypt stored
  tokens by itself yet, so keep the previous key until every connected account has been reconnected.
- **Logs:** web and worker write one JSON line per event. A request carries `requestId`; a publish started by it logs the same
  `requestId` in the worker. Search Coolify's logs for that value to follow a post from the click to the network.

## Checklist after the first deploy

- [ ] Health endpoint ready, headers present.
- [ ] Owner signed in; sign-in mail passes SPF, DKIM and DMARC.
- [ ] GitHub connected, Refresh shows the apps and posts.
- [ ] At least one network connected and a test post to a test account published.
- [ ] Settings, Backup, Executions shows a backup, also available in your S3 storage.
