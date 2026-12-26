# Contributing

Thank you for helping. For anything larger than a small fix, please open an issue first, so nobody works on
something that will not be merged.

## Set up

You need Node 24, pnpm (the version in `package.json`) and Docker.

```bash
pnpm install
git config core.hooksPath .githooks
```

The hook looks for secrets with [gitleaks](https://github.com/gitleaks/gitleaks) before each commit.

## Check a change

```bash
pnpm check                      # lint, types, texts, format and the tests your change touches
pnpm e2e:local integrations     # one browser spec against a local build; --both adds the phone width
```

Both start their own Postgres, storage and mailbox in Docker and remove them at the end. Pull requests run
everything; [docs/ci.md](docs/ci.md) explains the jobs.

## Rules

- **Tests never reach a real service.** GitHub, the social networks and Cloudflare are played by
  `tools/mock-servers`. A guard fails any test that calls the real ones.
- **Every route asks for permission on the server**, through `guardRequest` or `authorize()`. Hiding a button
  is not a check. A test fails when a route does not ask.
- **No secrets, real addresses or names of people** in files. Use `you@example.com`.
- **No invented numbers, quotes or sample posts** in the interface. Pages need an empty, a loading and an
  error state, and work by keyboard, on a phone and in both themes.
- Write a test that fails without your change.
- No em dashes in texts, code or documents. `pnpm check:text` looks for them.

## License of your work

What you contribute is under the same license as the project, [AGPL-3.0-only](LICENSE). Only send work that
you may license this way.
