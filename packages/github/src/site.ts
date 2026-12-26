import type { Db } from "@studio/core/db/client";
import type { SiteProfile } from "@studio/core/site/profile";
import { getSiteProfile, SITE_NOT_SET_UP } from "@studio/core/site/store";
import { getConnection, type RepoConnection } from "./connection";
import { githubApi, type Failure, type PostGithub } from "./deps";
import { GITHUB_MESSAGES } from "./messages";
import { isStudioPlace, STUDIO_PLACE, studioReader, type PostReader } from "./studio-posts";

export type ConnectedSite = { ok: true; connection: RepoConnection; site: SiteProfile };

/** The connected repository and how the site in it keeps its posts. Reading the repository needs both. */
export async function connectedSite(db: Db): Promise<ConnectedSite | Failure> {
  const connection = await getConnection(db);
  if (!connection)
    return { ok: false, status: 409, code: "not_connected", message: GITHUB_MESSAGES.notConnected };
  const site = await getSiteProfile(db);
  return site ? { ok: true, connection, site } : SITE_NOT_SET_UP;
}

/** Where posts are read and written: the connected repository, or the Studio itself when an Owner chose that. */
export async function postPlace(db: Db): Promise<ConnectedSite | Failure> {
  const site = await getSiteProfile(db);
  return site?.inStudio ? { ok: true, connection: STUDIO_PLACE, site } : connectedSite(db);
}

export const readerOf = (deps: PostGithub, connection: RepoConnection): PostReader =>
  isStudioPlace(connection) ? studioReader(deps.db) : githubApi(deps, connection.installationId);
