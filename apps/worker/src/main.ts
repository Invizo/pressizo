import { aiDepsFrom } from "@studio/core/ai/deps";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import type { RunnerDeps } from "@studio/core/backup/execute";
import { matchFolder } from "@studio/core/backup/executions";
import { claimImport, dropOldUploads } from "@studio/core/backup/import";
import { runImport } from "@studio/core/backup/import-run";
import { createBackupStore } from "@studio/core/backup/run";
import { initLogger } from "@studio/core/logging/logger";
import { createSmtpMailer } from "@studio/core/mail/mailer";
import { createStorage, storageConfigFrom } from "@studio/core/media/storage";
import type { Mailer } from "@studio/core/mail/mailer";
import type { PostDeps } from "@studio/github/blog/save";
import { keptInStudio } from "@studio/core/site/storage";
import { resolveGithubConfig, type GithubConfig } from "@studio/github/config";
import { githubCredentialStore } from "@studio/github/core-credential-store";
import { createCredentialStore, type CredentialStore } from "@studio/core/credentials/store";
import { createSecretBox, keyRingFromConfig } from "@studio/core/crypto/secrets";
import { wireCredentialStore } from "@studio/networks/credential-wiring";
import { resolveNetworkSettings } from "@studio/networks/setup";
import { beat } from "./heartbeat";
import type { PgBoss } from "pg-boss";
import { blogPublishJobs } from "./jobs/blog-publish";
import { createBoss, registerJobs, startPolling } from "./jobs/index";
import type { JobContext } from "./jobs/types";
import { readTimeZone } from "@studio/core/workspace/time-zone";

const HEARTBEAT_INTERVAL_MS = 10_000;
/** How often the worker re-reads network setup saved in the Studio, so a change needs no restart. */
const SETTINGS_REFRESH_MS = 30_000;
const IMPORT_LOOK_MS = 3_000;
/** How long an import waits for posts that are being sent. One that takes longer is marked as missed, not sent twice. */
const IMPORT_STOP_MS = 60_000;

const log = initLogger({ service: "worker" });

const sharedStore = () =>
  createCredentialStore({ db: db(), box: createSecretBox(keyRingFromConfig(config())) });

/** The zone chosen in Settings. UTC until then: nothing can be scheduled without one, so it only decides backups. */
const zoneNow = async () => (await readTimeZone(db(), config().WORKSPACE_TIME_ZONE)).zone;

/**
 * What publishing a post needs, or null while there is no place to publish to: no GitHub App (environment or saved in
 * the Studio), and posts are not kept in the Studio either.
 */
async function blogDeps(
  github: GithubConfig | null,
  mailer: Mailer,
  timeZone: string,
): Promise<PostDeps | null> {
  if (!github && !(await keptInStudio(db()))) return null;
  const cfg = config();
  return {
    db: db(),
    timeZone,
    github: { db: db(), config: github, mailer, appUrl: cfg.APP_URL },
    store: createStorage(storageConfigFrom(cfg)),
  };
}

const githubStore = (store: CredentialStore) => githubCredentialStore(store);

async function context(store: CredentialStore): Promise<JobContext> {
  const cfg = config();
  const github = (await resolveGithubConfig(cfg, githubStore(store))).config;
  const timeZone = await zoneNow();
  const say = (line: string) => log.info(line);
  const mailer = createSmtpMailer(cfg);
  const accounts = {
    db: db(),
    box: createSecretBox(keyRingFromConfig(cfg)),
    settings: await resolveNetworkSettings(cfg, wireCredentialStore(store)),
    appUrl: cfg.APP_URL,
    mailer,
  };
  const storageCfg = storageConfigFrom(cfg);
  const media = { db: db(), store: createStorage(storageCfg) };
  const backup: RunnerDeps = {
    db: db(),
    databaseUrl: cfg.DATABASE_URL,
    dir: cfg.BACKUP_DIR,
    store: createBackupStore(storageCfg, media.store),
    media: storageCfg,
    box: accounts.box,
    mailer,
    appUrl: cfg.APP_URL,
    start: { zone: timeZone, retentionDays: cfg.BACKUP_RETENTION_DAYS },
  };
  return {
    log: say,
    timeZone,
    accounts,
    media,
    ai: aiDepsFrom(cfg, db(), accounts.box),
    backup,
    blog: await blogDeps(github, mailer, timeZone),
  };
}

/**
 * Keeps the worker in step with what an Owner saves in the Studio, so a change needs no restart: network client
 * values are re-read into `accounts.settings`, the time zone goes where jobs read it, and a GitHub App created or replaced on the Integrations page is
 * picked up. When the App appears while the blog jobs were not registered (it was not set up at start), they are
 * registered then.
 */
function followSetup(ctx: JobContext, boss: PgBoss, store: CredentialStore): () => Promise<void> {
  const cfg = config();
  const accounts = ctx.accounts;
  let stopBlogPolling: (() => Promise<void>) | null = null;
  const reload = async () => {
    try {
      ctx.timeZone = await zoneNow();
      if (ctx.blog) ctx.blog.timeZone = ctx.timeZone;
      if (ctx.backup) ctx.backup.start.zone = ctx.timeZone;
    } catch (error) {
      log.warn({ event: "time_zone.reload_failed", err: error }, "the time zone could not be read again");
    }
    try {
      if (accounts) accounts.settings = await resolveNetworkSettings(cfg, wireCredentialStore(store));
    } catch (error) {
      log.warn({ event: "network_setup.reload_failed", err: error }, "network setup could not be reloaded");
    }
    try {
      const { config: github } = await resolveGithubConfig(cfg, githubStore(store));
      if (ctx.blog) {
        ctx.blog.github.config = github;
        return;
      }
      ctx.blog = await blogDeps(github, accounts?.mailer ?? createSmtpMailer(cfg), ctx.timeZone);
      if (!ctx.blog) return;
      const names = await registerJobs(boss, ctx, blogPublishJobs());
      stopBlogPolling = startPolling(boss, ctx, blogPublishJobs());
      log.info({ event: "github.picked_up", jobs: names }, "a place for posts was found, blog jobs started");
    } catch (error) {
      log.warn({ event: "github_setup.reload_failed", err: error }, "GitHub App setup could not be reloaded");
    }
  };
  const timer = setInterval(() => void reload(), SETTINGS_REFRESH_MS);
  return async () => {
    clearInterval(timer);
    await stopBlogPolling?.();
  };
}

type Work = { ctx: JobContext; stop: (timeout: number) => Promise<void> };

/** Starts the queue and everything that looks for work. */
async function work(store: CredentialStore): Promise<Work> {
  const boss = createBoss(config().DATABASE_URL);
  boss.on("error", (error: Error) => log.error({ event: "queue.error", err: error }, "job queue error"));
  await boss.start();
  const ctx = await context(store);
  const stopFollowing = followSetup(ctx, boss, store);
  const registered = await registerJobs(boss, ctx);
  const stopPolling = startPolling(boss, ctx);
  log.info({ event: "worker.started", jobs: registered }, "worker started");
  return {
    ctx,
    async stop(timeout) {
      const waited = new Promise<void>((done) => setTimeout(done, timeout).unref());
      await Promise.race([Promise.all([stopPolling(), stopFollowing()]), waited]);
      await boss.stop({ graceful: true, timeout });
    },
  };
}

async function start(): Promise<void> {
  beat();
  const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
  const store = sharedStore();
  const dir = config().BACKUP_DIR;
  let present = await work(store);
  await matchFolder(db(), dir).catch((error: unknown) =>
    log.warn({ event: "backup.folder_unread", err: error }, "the backup folder could not be read"),
  );

  let importing = false;
  /** An import replaces the database, so everything else of the worker stops for it and starts again on the new one. */
  const lookForImport = async () => {
    if (importing) return;
    importing = true;
    try {
      const request = await claimImport(db(), dir, new Date());
      if (!request) return void (await dropOldUploads(dir));
      const backup = present.ctx.backup!;
      await runImport(backup, request, () => present.stop(IMPORT_STOP_MS));
      present = await work(store);
    } finally {
      importing = false;
    }
  };
  const importTimer = setInterval(
    () =>
      void lookForImport().catch((error: unknown) => {
        log.fatal({ event: "worker.import_crashed", err: error }, "the worker starts again after an import");
        process.exit(1);
      }),
    IMPORT_LOOK_MS,
  );

  const stop = () => {
    clearInterval(timer);
    clearInterval(importTimer);
    log.info({ event: "worker.stopping" }, "worker stopping");
    void present.stop(10_000).finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

start().catch((error) => {
  log.fatal({ event: "worker.crashed", err: error }, "worker crashed");
  process.exit(1);
});
