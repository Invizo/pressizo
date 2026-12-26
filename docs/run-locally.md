# Run the Studio on your own computer

You need Docker Desktop, or Docker Engine with Compose v2, and `openssl`. Everything else runs in containers.

## Start

```bash
tools/studio.sh up
```

The first start creates `.env.local` with fresh random keys, builds the images and starts the web app, the worker, Postgres, file storage and a mail viewer. Then it prints the addresses:

| What                                   | Address               | Setting        |
| -------------------------------------- | --------------------- | -------------- |
| Studio                                 | http://localhost:3010 | `STUDIO_PORT`  |
| Mail viewer (sign-in codes, all mails) | http://localhost:8125 | `MAIL_PORT`    |
| File storage                           | http://localhost:9010 | `STORAGE_PORT` |

Sign in as the address in `OWNER_EMAIL`, `owner@example.com` unless you change it. The code is in the mail viewer.

All of it listens on this computer only. GitHub and the social networks are the real ones, also here: an account you connect is a real account, and a post you publish is public.

| Command                               | What it does                                             |
| ------------------------------------- | -------------------------------------------------------- |
| `tools/studio.sh init`                | Creates `.env.local` without starting anything           |
| `tools/studio.sh status`              | What runs, and at which address                          |
| `tools/studio.sh down`                | Stops the Studio; the data stays                         |
| `tools/studio.sh compose logs -f web` | Any other Docker Compose command, here the web app's log |
| `tools/studio.sh compose down -v`     | Stops it and deletes its database and files for good     |

## Your own settings

Every setting is in `.env.local`, and nowhere else. `.env.example` lists all of them with an explanation. To fill in your own before the first start:

```bash
tools/studio.sh init
```

Change what you need, then start. After a change, `tools/studio.sh up` again applies it. `.env.local` is not committed. Copy it to a safe place: without its `ENCRYPTION_KEY` the saved network and GitHub sign-ins cannot be read any more.

These are worked out when they are empty, so leave them empty here:

- `APP_URL`: `http://localhost:` and `STUDIO_PORT`, or `TUNNEL_HOST` with the tunnel.
- `S3_PUBLIC_ENDPOINT`: `http://localhost:` and `STORAGE_PORT`, or `TUNNEL_FILES_HOST` with the tunnel.
- `WEBHOOK_BASE_URL`: `TUNNEL_HOST`.

One you will want to set: `BLOG_BASE_URL`, the address of the site your posts appear on, for example `https://blog.example.com`. The time zone is chosen in the Studio, under Settings; the script lets it start with the one of your computer.

A port is taken? Change `STUDIO_PORT`, `STORAGE_PORT` or `MAIL_PORT`. A second Studio on the same computer needs a copy of the repository with other ports and another `COMPOSE_PROJECT_NAME`.

### Coming from the older setup

If this folder has a `.env` from before, the first `tools/studio.sh up` takes its values over into `.env.local`: the same keys, database, posts and connections. Only the password of the file storage changes, because the old one is printed in this repository. The script does not change or delete `.env`. When there is data of two older Studios, it stops and asks which one to use: `tools/studio.sh init --project NAME`.

`compose.local.yaml`, `tools/init-env.sh` and `tools/webhook-tunnel.sh` belong to the older setup and are not used any more.

## With a public address: the Cloudflare tunnel

Some things need an address the internet can reach: GitHub's webhook, and networks that fetch pictures and video themselves. A Cloudflare tunnel gives your local Studio one for as long as the command runs. Nothing is opened in your router.

Once, with a domain that is in your Cloudflare account ([cloudflared for other systems](https://developers.cloudflare.com/tunnel/downloads/)):

```bash
brew install cloudflared
```

```bash
cloudflared tunnel login
```

```bash
cloudflared tunnel create my-studio
```

```bash
cloudflared tunnel route dns my-studio studio-dev.example.com
```

```bash
cloudflared tunnel route dns my-studio studio-dev-files.example.com
```

Put both names directly below your domain, as above: Cloudflare's free certificate covers one level only. Then fill in `.env.local`:

```bash
TUNNEL_NAME=my-studio
TUNNEL_HOST=studio-dev.example.com
TUNNEL_FILES_HOST=studio-dev-files.example.com
```

And start:

```bash
tools/studio.sh up --tunnel
```

The Studio now runs at `https://` and `TUNNEL_HOST`. Sign in there: a sign-in at `localhost` no longer works, and the page says so and links to the right address. The mail viewer and the database stay on this computer. Ctrl-C closes the tunnel; `tools/studio.sh up` brings the local address back.

Return addresses at GitHub and the networks contain the Studio's address, so register the one you use. The setup steps on Accounts show the exact address to copy.

**Only the webhook.** `tools/studio.sh up --webhook-only` keeps the Studio at its local address and lets GitHub's webhook in, nothing else. `TUNNEL_NAME` and `TUNNEL_HOST` are enough for it.

**Who can open it.** Anyone who knows the address sees the sign-in page. Nobody gets further without a code mailed to a member, and the codes arrive in the mail viewer on your computer. The tunnel does not start with keys that are printed in this repository. For another lock in front, add a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) application for `TUNNEL_HOST`, and leave the path `/api/github/webhook` out of it: GitHub cannot sign in there. Do not put one in front of `TUNNEL_FILES_HOST`, or the networks cannot fetch files. Its links are signed and expire.

## What works where

The Studio answers this for its present settings: Owners find "What works at this address" at the end of Accounts. In short:

|                                 | `localhost`                      | Tunnel               |
| ------------------------------- | -------------------------------- | -------------------- |
| X, LinkedIn, Facebook, YouTube  | Connect and post                 | Connect and post     |
| Instagram                       | Connect; it cannot fetch files   | Connect and post     |
| Changes made directly on GitHub | After **Refresh apps and posts** | Arrive by themselves |

What a network allows also depends on its developer app, for example on its review: see `docs/networks/`.

## Files in a bucket of your own

The Studio works with any S3 compatible storage. For Cloudflare R2, create a bucket and an API token with read and write access to that bucket only, then set in `.env.local`:

```bash
S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
S3_PUBLIC_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=<bucket name>
S3_ACCESS_KEY_ID=<access key id>
S3_SECRET_ACCESS_KEY=<secret access key>
```

Files that are already in the local storage are not moved. A bucket of your own is public enough for Instagram, so `TUNNEL_FILES_HOST` is not needed then.

## When something is wrong

- **The start stops and names a setting.** It is missing in `.env.local`; the message says which one.
- **A container is not healthy.** `tools/studio.sh compose logs web` (or `worker`, `migrate`, `s3`) shows why.
- **"No space left on device".** Docker's own disk is full. `docker system df` shows what takes the room.
- **`/api/health/ready`** answers whether the database, the storage and the mail server respond.
