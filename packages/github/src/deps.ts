import { and, eq } from "drizzle-orm";
import type { Db } from "@studio/core/db/client";
import { githubInstallations } from "@studio/core/db/schema";
import type { Mailer } from "@studio/core/mail/mailer";
import { createGithubApi, GithubError, NotApprovedError, type GithubApi } from "./api";
import type { GithubConfig } from "./config";

/** What the GitHub code needs from outside. Tests pass `api` to use a fake and `now` to control time. */
export type GithubDeps = {
  db: Db;
  config: GithubConfig;
  mailer: Mailer;
  /** APP_URL, for the link in the "Disconnected" email. */
  appUrl: string;
  api?: (installationId: string) => GithubApi;
  now?: () => Date;
};

/** What posts need. Without a GitHub App `config` is null: enough for posts that are kept in the Studio. */
export type PostGithub = Omit<GithubDeps, "config"> & { config: GithubConfig | null };

/**
 * The only way the Studio reads or writes a repository. Every call first checks that an Owner approved the installation,
 * so no route, job or stored connection can use another one.
 */
export const githubApi = (deps: PostGithub, installationId: string): GithubApi => {
  if (deps.api) return deps.api(installationId);
  if (!deps.config) throw new GithubError("The GitHub App is not set up.", null);
  return createGithubApi(deps.config, installationId, async () => {
    const [approved] = await deps.db
      .select({ id: githubInstallations.installationId })
      .from(githubInstallations)
      .where(
        and(
          eq(githubInstallations.installationId, installationId),
          eq(githubInstallations.status, "approved"),
        ),
      );
    if (!approved) throw new NotApprovedError();
  });
};

export const now = (deps: Pick<GithubDeps, "now">): Date => (deps.now ? deps.now() : new Date());

/** The member behind an action, for the activity log. */
export type GithubActor = {
  memberId: string | null;
  email: string | null;
  name: string | null;
  ip?: string | null;
};

export type Failure = { ok: false; status: number; code: string; message: string };
export const fail = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});
