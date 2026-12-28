# CI pipeline

`.github/workflows/ci.yml` runs on every push and pull request. It never publishes an image: `.github/workflows/image.yml` does, see "Images" below. The target is under seven minutes for the whole workflow. Between 26 and 28 December 2026 it took five to seven, and the slowest lane set the time. Permissions are `contents: read`, and a new push to a branch cancels the run in progress.

## Jobs

All jobs start at the same time except the end-to-end lanes, which wait for the web build.

| Job                                                                                                       | What it runs                                                                                                  | Needs     |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------- |
| `lint`                                                                                                    | `pnpm lint`                                                                                                   |           |
| `typecheck`                                                                                               | `pnpm typecheck`                                                                                              |           |
| `unit`                                                                                                    | `pnpm test` (Vitest unit project) and `pnpm test:live` (skipped without `LIVE_` variables)                    |           |
| `hygiene`                                                                                                 | `pnpm check:text`, `pnpm format:check`, `pnpm audit --audit-level critical`                                   |           |
| `integration` (x3)                                                                                        | Vitest integration project split with `--shard`, contract project in part 1, against Postgres 17, S3, Mailpit |           |
| `web-build`                                                                                               | `pnpm --filter @studio/web build`, packed as the `web-build` artifact                                         |           |
| `e2e` (x18 lanes)                                                                                         | The Playwright suite, see below                                                                               | web-build |
| `images` (web/worker; migrate is the worker image with another command and is covered by the worker scan) | Docker build with the layer cache, non-root check, Trivy scan (critical with a fix fails the job)             |           |

Every job installs once, from the pnpm store cached on `pnpm-lock.yaml` (`.github/actions/setup`).

## End-to-end lanes

`tools/ci/e2e-lane.sh` starts the same stack as `compose.test.yaml` as plain processes on the runner: migrate, two mock servers (`mocks` on 127.0.0.2 and the setup mock on localhost, both port 4010), the web app on 3000, the setup web app on 3001 and the worker. Postgres, S3 and Mailpit come from `compose.test.yaml` itself (`tools/ci/services.sh`, ports published by `compose.ci.yaml`). The environment of every process is read from `compose.test.yaml` with `docker compose config`, so the two cannot drift. The host names `web`, `postgres`, `s3`, `mailpit` and `mocks` are mapped in `/etc/hosts`.

The web app is the Next.js standalone build from the `web-build` job, so no lane builds it. Chromium comes from the Playwright browser cache (`~/.cache/ms-playwright`, keyed on the pinned Playwright version 1.66.1).

Each lane has its own throwaway services and runs the `setup` project first. Together the lanes cover every project once:

| Lanes | Selection                                              |
| ----- | ------------------------------------------------------ |
| 6     | `desktop-light`, `--shard=1/6` to `6/6`                |
| 6     | `mobile-dark`, `--shard=1/6` to `6/6`                  |
| 4     | one each of the four `story-*` projects                |
| 2     | `setup-stack-desktop-light`, `setup-stack-mobile-dark` |

Playwright shards by file and by test count, not by time. A story project is one long test (it waits for the worker's one minute sweep) and cannot be split, so about two minutes is the floor for a lane. If you add a project to `playwright.config.ts`, add a lane for it: `tools/ci-workflow.test.ts` fails when a project has no lane. When a lane runs long, raise the shard count of its project in the matrix (the test checks that the parts add up).

A failing lane uploads `test-results` (traces, screenshots, the service logs under `ci-logs`) as the `e2e-<lane>` artifact for 14 days.

## What the CI run does not do

The full Docker run, `docker compose -f compose.test.yaml run --rm test`, is still the complete local check and is the one that runs the application from the production image. The CI lanes run the same specs against the same Next.js build but not inside the images; the `images` job builds, scans and user-checks the three production images, but does not start them. Run the compose command before a release.

## Caches

- pnpm store, keyed on the lockfile (setup-node).
- `apps/web/.next/cache`, keyed on the lockfile and the commit, restored from the latest earlier one.
- Playwright Chromium, keyed on the version.
- BuildKit layers for the images job in the Actions cache (`type=gha`, one scope for web and one for worker and migrate).
- The Trivy vulnerability database, keyed on the day.

A change to `pnpm-lock.yaml` or a cold cache (the first run on a branch, or after seven days without one) adds up to a minute.

## Cost

A run uses roughly 60 to 70 runner minutes, because the 18 lanes each carry about a minute of setup. In a private repository these minutes are billed. Fewer lanes are cheaper and slower: the matrix is the knob.

## Images

`.github/workflows/image.yml` runs in the public repository only, on every push to `main` and on tags such as `v0.1.0`. It
builds `ghcr.io/invizo/pressizo-web` and `ghcr.io/invizo/pressizo-worker`, starts them with `tools/ci/try-coolify-file.sh`
the way `compose.coolify.yaml` does on a server, and publishes them only when the Studio answered. `main` follows the main
branch. A tag also becomes that version and `latest`.

Uploads to the registry and downloads of the service images go through `tools/ci/retry.sh`: at most 90 seconds a try and
three tries. On 28 December 2026 one upload hung for 283 seconds, which made a build of two and a half minutes take seven,
and Docker Hub answered 502 to five lanes before their first test.
