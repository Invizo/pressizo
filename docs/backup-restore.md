# Backup and restore

Backups are made and restored under **Settings, Backup**, by members who may set up connections. This page says what a
backup holds, how to keep a copy somewhere else, and how to bring the Studio back on a new, empty server, which is the
one case the page cannot help with.

## What a backup holds

The whole database (members, roles, drafts, social posts, accounts, settings, activity log) and the uploaded files. In
the backup folder `BACKUP_DIR` (`/backups`, a named volume in `compose.prod.yaml`) these are:

| File                                           | Contents                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `postgres/studio-<stamp>.dump`                 | The database as a `pg_dump` custom-format file, without the job queue tables: the worker builds those again itself. |
| `media/manifests/studio-<stamp>.manifest.json` | The list of uploaded files at that moment, with size and content type.                                              |
| `media/objects/<key>` and `media/types/<key>`  | A copy of every uploaded file. A file is copied once, so the next backup only copies what is new.                   |

`<stamp>` is the UTC time, for example `studio-20270110-023000`.

**Not in these backups:**

- **Secrets.** `ENCRYPTION_KEY` (and `ENCRYPTION_KEY_PREVIOUS`) and `AUTH_SECRET` are not stored in any backup. Keep them in
  your password manager. Without `ENCRYPTION_KEY` the saved network tokens cannot be read and every social account has to
  be connected again. Without `AUTH_SECRET` nobody's session or open invite survives and sign-in codes hash differently.
  The restore below needs the same values as the old server.
- **Blog content.** Posts live in the store repository on GitHub; the Studio's copy is rebuilt by Refresh. The backup holds
  the Studio-only parts (drafts, SEO fields, review notes, history).
- **Cloudflare, GitHub and network accounts.** Reconnect nothing: the tokens are in the database, encrypted, and come back
  with the restore. Networks that were revoked in the meantime show "Reconnect".

## Schedule, storages, retention

- **Schedule.** Frequency is a cron expression with five fields or `every_minute`, `hourly`, `daily`, `weekly`, `monthly`,
  `yearly`, in the time zone of the workspace. At first a backup runs once a day at the time of the earlier nightly
  backup. "Back up now" works with the schedule off, too.
- **S3 storage.** The backup folder is on the same machine as the database, and a lost disk takes both. So add a storage at
  another provider, for example Cloudflare R2 or Amazon S3: create the bucket and a key there, enter them under
  "New storage", and press "Enable S3". The Studio saves a storage only after it answered, never creates a bucket, and
  refuses the bucket of its own uploaded files.
- **Retention.** Local and S3 backups each have a number, days and gigabytes, where 0 means no limit. The first start takes
  the days from `BACKUP_RETENTION_DAYS`. The newest good backup is never deleted, and only files the Studio wrote are.
- **Executions.** Each run with its result, output, download and delete. "S3 warning" means that the local backup is fine and
  at least one storage did not take it.

Owners get one email at the first failure, at most one a day while it goes on, and one when it works again.

## Go back to a backup

An Owner presses "Import backup", chooses a file to upload, a file on the server or one in a storage, and types RESTORE.
The Studio checks the backup in a second database first and takes a backup of the present state. If anything fails, it
goes on with the state from before. Afterwards everybody signs in again, and posts whose time has passed meanwhile are
listed as missed and not sent.

The backup has to come from a Studio with the same `ENCRYPTION_KEY`, and not from a newer version.

## From the command line

```sh
docker compose -f compose.prod.yaml exec worker pnpm --filter @studio/worker backup
docker compose -f compose.prod.yaml exec worker pnpm --filter @studio/worker backup:list
```

In Coolify, open the worker's terminal and run the same `pnpm` commands. `backup` uses the settings of the page.

## Restore on a fresh server

You need: this repository, the environment values of the old server (above all `ENCRYPTION_KEY`, `AUTH_SECRET`, `APP_URL`,
`S3_BUCKET`), and a backup on the new server, for example in `/srv/studio-backups`: the folder `studio-backups` of your
storage (`postgres/` and `media/`), or a downloaded `.tar.gz`, unpacked there.

1. **Start only the database and storage.** Use the same `compose.prod.yaml` and environment as for a normal deploy. If
   Postgres and storage are managed services, create an empty database and an empty bucket there and skip this step.

   ```sh
   docker compose -f compose.prod.yaml up -d postgres s3     # profiles bundled-db and bundled-storage
   ```

2. **Restore into the empty database and bucket.** This replaces whatever is in the target database, so it asks for `--yes`.
   By default it uses the newest dump and the manifest taken with it. Add `--dump <name>` (and `--manifest <name>`) to go back to
   an earlier night (`backup:list` shows names).

   ```sh
   docker compose -f compose.prod.yaml run --rm --no-deps -v /srv/studio-backups:/backups worker \
     pnpm --filter @studio/worker backup:restore -- --yes
   ```

   Output: the dump and manifest used and how many files were put back in the bucket.

3. **Start everything.** The migration step runs first. It does nothing when the restored database is already current, and
   brings it up to date when the code is newer than the backup.

   ```sh
   docker compose -f compose.prod.yaml up -d
   ```

4. **Check.**
   - `https://studio.example.com/api/health/ready` answers `{"ready":true,...}`.
   - The Owner asks for a sign-in code and signs in. Team, Activity, Posts and Files show the data of the backup day.
   - Accounts shows the connected accounts. Anything that was revoked or expired since shows "Reconnect".
   - Press Refresh on Integrations so blog posts catch up with commits made since the backup.
   - Posts that were scheduled for a time that has passed during the outage show as missed or are sent according to the usual
     rules (blog posts more than six hours late are marked missed; social deliveries follow their own late rule).

5. **Point DNS at the new server** if the address changed, and update `APP_URL` if the domain changed.

### Practise it

Do this drill after any change to storage or the database setup, and at least once a year. Use a separate compose project
name and a throwaway database so the live Studio is untouched:

```sh
docker compose -p studio-drill -f compose.prod.yaml up -d postgres s3
docker compose -p studio-drill -f compose.prod.yaml run --rm --no-deps -v /srv/studio-backups:/backups worker \
  pnpm --filter @studio/worker backup:restore -- --yes
docker compose -p studio-drill -f compose.prod.yaml up -d
# when done
docker compose -p studio-drill -f compose.prod.yaml down -v
```

`RESTORE_DATABASE_URL` sends a restore to a different database than `DATABASE_URL` when you want to look at a backup next
to the live data.

## How it is tested

The tests beside `packages/core/src/backup` run backup, upload, retention, import and restore against a real Postgres and
an S3 storage, among them a wrong key, a broken storage beside a good one, and an import that fails half way. They need a
`pg_dump` at least as new as the server. `e2e/backup.spec.ts` goes through the page: schedule, storage, "Back up now",
download, and an import with a new sign-in.

The steps for a new server were last run on a throwaway stack before the Backup page existed. The commands are the same;
practise them once with your own storage.
