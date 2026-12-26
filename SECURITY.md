# Security

## Report a problem

Please do not open a public issue. Use **Report a vulnerability** on the **Security** tab of this repository
on GitHub. Only the maintainers can read it there.

Say which version or commit you looked at, how to repeat the problem, and what somebody could do with it.
Please leave out real secrets and the data of other people.

## Which version is supported

Only the newest state of the main branch gets fixes. There are no fixes for older copies.

## If you run a Studio

- Keep `ENCRYPTION_KEY` and `AUTH_SECRET` out of the repository and in a password manager.
- Set `TRUST_PROXY=true` only behind a proxy that you control. Limits per address depend on it.
- Leave the database and the storage reachable only from the Studio's own network.
- A hidden post is a file in your repository. Read "Hidden posts" in [docs/site-setup.md](docs/site-setup.md).
