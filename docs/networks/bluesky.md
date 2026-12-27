# Bluesky setup

In the Studio, anyone who may connect accounts uses Connect Bluesky on the Accounts page. There is no developer app and no Set up form, and nothing for an Owner to enter.

Bluesky has no OAuth step in Studio and no developer app to register. A member connects with their handle and an app password, which Studio exchanges for a session with `com.atproto.server.createSession`. Lexicons: https://github.com/bluesky-social/atproto/tree/main/lexicons/com/atproto. Checked 2026-12-21.

## Redirect URL

There is no redirect URL: no redirect happens. The accounts callback `https://studio.example.com/api/accounts/callback/bluesky` is not used.

## Member steps

1. In Bluesky open Settings, then Privacy and security, then App passwords.
2. Add an app password named for Studio. Bluesky shows it once.
3. In Studio, Accounts, Connect Bluesky, enter the handle and the app password.

An app password can be revoked at any time in the same Bluesky settings page, which ends Studio's access without touching the main password. Studio never asks for the main password.

## Permissions

An app password can post, read and delete the account's own records. Bluesky has no finer scopes for app passwords. Do not tick the option that allows access to direct messages.

## Environment

| Variable              | Purpose                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `BLUESKY_ENABLED`     | `true` (default) offers Bluesky on the Accounts page; `false` switches it off                                 |
| `BLUESKY_SERVICE_URL` | Server that answers `createSession`, default `https://bsky.social`. Change for a self-hosted PDS or the mock. |

## Review

No review. There is nothing to apply for.

## Things to know

- First comment: works with the app password.
- Posts are limited to 300 graphemes. Studio counts graphemes, not characters.
- Images are limited to 1,000,000 bytes each and four per post.
- The record key comes from the delivery's attempt id, so a retry names the same post instead of creating a second one.
- Video upload goes straight to the account's server; whether every server accepts that is not stated in the lexicons and is what `pnpm test:live` should confirm first.
