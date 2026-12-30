<p align="center"><img src="docs/pictures/icon.svg" width="80" height="80" alt=""></p>

<h1 align="center">Pressizo</h1>

<p align="center">
  <strong>Your blog and your social media in one place, on your own server.</strong><br>
  Write posts for your website, plan social posts on one calendar, and publish both as a team.
</p>

<p align="center">
  <a href="https://github.com/Invizo/pressizo/actions/workflows/ci.yml"><img src="https://github.com/Invizo/pressizo/actions/workflows/ci.yml/badge.svg" alt="Checks"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/v/tag/Invizo/pressizo?label=version" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-004963" alt="License AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#try-it-on-your-computer">Try it</a> ·
  <a href="#run-it-on-a-server">Install</a> ·
  <a href="#guides">Guides</a> ·
  <a href="CHANGELOG.md">Release notes</a> ·
  <a href="https://github.com/Invizo/pressizo/issues">Report a problem</a>
</p>

![The calendar with scheduled blog and social posts of two example companies](docs/pictures/calendar.png)

## What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/pictures/editor.png" alt="The post editor with an example article, its cover, app and publishing date">
      <h3>Blog</h3>
      A visual and a Markdown editor, images, drafts, review before publishing, scheduled posts and version history.
      Posts are Markdown files in your GitHub repository, or stay in Pressizo's own database.
    </td>
    <td width="50%" valign="top">
      <img src="docs/pictures/compose.png" alt="The composer with one text for several accounts">
      <h3>Social</h3>
      Write once and adjust per network, for X, LinkedIn, Facebook, Instagram and YouTube. Calendar, queue and
      approval. Posts go out through each network's official API.
    </td>
  </tr>
</table>

- **Your website reads the posts** through a read-only address with a key of its own: [docs/website-api.md](docs/website-api.md).
  A site built from a repository keeps its layout; fields Pressizo does not know stay as they are.
- **Docs and tables** for plans, briefs, notes and lists: docs inside docs, several people writing at once, blocks that
  show a post or an idea as it is now, and tables you can also see as a board, a calendar or a list:
  [docs/marketing.md](docs/marketing.md).
- **Projects and tasks** with states of your own, as a list, a board or a timeline. A task can wait for another one or
  come again, and everybody has their own list: [docs/work.md](docs/work.md).
- **Team**: invites and accounts you approve, sign-in with a password or an email code, roles you can edit, an
  activity log.
- **Writing help and covers with AI**: optional, with a key for the provider you choose. One person can connect it
  for the whole team, and roles decide who may.
- **API and MCP server**: the same actions for scripts and assistants, with the rights of the person who
  connected them: [docs/api-and-mcp.md](docs/api-and-mcp.md).
- **Backups** on a schedule to S3 storage, and an import that brings everything back.

Every feature is in this repository. There is no paid edition.

## What it does not do

- It edits blog posts, not every page and file of a website. In a repository it reads Markdown files with YAML
  frontmatter, one file per post. MDX, TOML frontmatter and posts kept as folders are listed as not read and are never
  changed.
- One installation serves one workspace, with one GitHub repository or its own database.
- It does not host your site.
- Each social network wants its own developer app, and some review it first. [docs/networks](docs/networks) has the
  steps.

## Try it on your computer

You need Docker with Compose v2, and `openssl`.

1. Start it. The first build takes a few minutes.

   ```bash
   tools/studio.sh up
   ```

   This creates `.env.local` with fresh random keys, starts everything and prints the addresses. To fill in your
   own settings first, run `tools/studio.sh init`; `.env.example` explains each one.

2. Open http://localhost:3010 and enter `owner@example.com`.

3. Read the code in the mail viewer at http://localhost:8125 and enter it in the Studio.

4. Open **Integrations**, connect GitHub, and [set up your site](docs/site-setup.md).

GitHub and the social networks are the real ones, also on your computer. An account you connect is a real
account, and a post you publish is public.

`tools/studio.sh up --tunnel` gives the same Studio a public https address through your own Cloudflare tunnel:
[docs/run-locally.md](docs/run-locally.md). `tools/studio.sh down` stops it. The data stays.

## Run it on a server

**With [Coolify](https://coolify.io)**, it takes one file. Nothing is built on your server, and Coolify makes the keys.

1. Add a resource from this repository with the build pack Docker Compose and the file `/compose.coolify.yaml`.
2. Give `web` your domain with port 3000 and `s3` a second one with port 9000.
3. Enter `OWNER_EMAIL`, `MAIL_FROM` and the values of your mail server, then deploy.

[docs/deploy-coolify.md](docs/deploy-coolify.md) has each step.

**With your own Postgres 17 and S3 storage**, or without Coolify, take [compose.prod.yaml](compose.prod.yaml). The images are
`ghcr.io/invizo/pressizo-web` and `ghcr.io/invizo/pressizo-worker`, for x86 servers.

If no Owner can sign in, run this in the terminal of the `worker` container. It prints a one-time code that works for 10
minutes, and the activity log records it.

```bash
pnpm studio:recovery-code
```

## Guides

| Guide                                    | For                                                     |
| ---------------------------------------- | ------------------------------------------------------- |
| [Set up your site](docs/site-setup.md)   | Connecting a repository, for example with Astro or Hugo |
| [Your website](docs/website-api.md)      | Showing the posts on any website                        |
| [Networks](docs/networks)                | The developer app of each social network                |
| [Coolify](docs/deploy-coolify.md)        | Running it on a server                                  |
| [Your own computer](docs/run-locally.md) | Trying it, also through a tunnel                        |
| [Backups](docs/backup-restore.md)        | Saving everything and bringing it back                  |
| [API and MCP](docs/api-and-mcp.md)       | Scripts and assistants                                  |
| [Docs](docs/marketing.md)                | Who sees a doc, its limits, and writing together        |
| [Tasks](docs/work.md)                    | Who sees a project, and what the Studio does by itself  |

## Where things are

| Path                 | What it holds                                                 |
| -------------------- | ------------------------------------------------------------- |
| `apps/web`           | Next.js app: pages and routes                                 |
| `apps/worker`        | Background jobs: publishing, numbers, backups                 |
| `packages/core`      | Configuration, database, permissions, encryption, shared code |
| `packages/github`    | Reading the repository and making commits                     |
| `packages/networks`  | One adapter per social network                                |
| `packages/api`       | What the API and the MCP server offer                         |
| `packages/ui`        | Design tokens and components                                  |
| `tools/mock-servers` | Pretend GitHub and networks for the tests                     |

## Contributing and security

[CONTRIBUTING.md](CONTRIBUTING.md) says how to run the checks, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) how we treat
each other. Please report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

## License

[AGPL-3.0-only](LICENSE). Whoever offers a changed version to others over a network has to offer them its
source as well; Settings links to it. Copyright (C) 2026 Invizo and the people who contribute. Parts by others are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
